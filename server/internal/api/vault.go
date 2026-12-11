package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/xpasqa/forestar-outliner/server/internal/auth"
)

// Vault PIN. The Vault is one trunk the apps keep hidden until this PIN is
// entered. This is a view lock: the Vault's notes sync like any other bullet
// (end-to-end encryption is planned). The PIN is stored as an argon2id hash,
// wrong guesses are counted, and too many lock the Vault for a while.

const (
	vaultFreeTries = 10               // wrong PINs allowed before a lockout
	vaultLockStep  = 15 * time.Minute // first lockout; each further wrong PIN adds one step
	vaultLockMax   = 24 * time.Hour
)

var pinRe = regexp.MustCompile(`^[0-9]{6}$`)

type vaultState struct {
	Configured bool `json:"configured"`
	// RetryIn is the number of seconds until the Vault accepts a PIN again.
	RetryIn int `json:"retryIn,omitempty"`
}

// loadVault returns the PIN hash, failed count and lock end (nil hash: no PIN yet).
func (a *API) loadVault(ctx context.Context, user uuid.UUID) (hash *string, failed int, lockedUntil *time.Time, err error) {
	var h string
	err = a.pool.QueryRow(ctx, `SELECT pin_hash, failed, locked_until FROM user_vault WHERE user_id = $1`, user).Scan(&h, &failed, &lockedUntil)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, 0, nil, nil
	}
	if err != nil {
		return nil, 0, nil, err
	}
	return &h, failed, lockedUntil, nil
}

func retryIn(lockedUntil *time.Time) int {
	if lockedUntil == nil {
		return 0
	}
	if d := time.Until(*lockedUntil); d > 0 {
		return int(d.Seconds()) + 1
	}
	return 0
}

func (a *API) getVault(w http.ResponseWriter, r *http.Request) {
	hash, _, lockedUntil, err := a.loadVault(r.Context(), userFrom(r).ID)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, vaultState{Configured: hash != nil, RetryIn: retryIn(lockedUntil)})
}

// checkPin verifies pin, counting failures. It writes the error response and
// returns false when the PIN is wrong or the Vault is locked out.
func (a *API) checkPin(w http.ResponseWriter, r *http.Request, user uuid.UUID, hash string, failed int, lockedUntil *time.Time, pin string) bool {
	if s := retryIn(lockedUntil); s > 0 {
		w.Header().Set("Retry-After", fmt.Sprint(s))
		writeError(w, http.StatusTooManyRequests, "vault_locked", fmt.Sprintf("Too many wrong PINs. Try again in %s", humanWait(s)))
		return false
	}
	if pinRe.MatchString(pin) && auth.CheckHash(pin, hash) {
		if failed > 0 {
			if _, err := a.pool.Exec(r.Context(), `UPDATE user_vault SET failed = 0, locked_until = NULL WHERE user_id = $1`, user); err != nil {
				a.internal(w, r, err)
				return false
			}
		}
		return true
	}
	failed++
	var until *time.Time
	if failed >= vaultFreeTries {
		d := vaultLockStep * time.Duration(failed-vaultFreeTries+1)
		if d > vaultLockMax {
			d = vaultLockMax
		}
		t := time.Now().Add(d)
		until = &t
	}
	if _, err := a.pool.Exec(r.Context(), `UPDATE user_vault SET failed = $2, locked_until = $3 WHERE user_id = $1`, user, failed, until); err != nil {
		a.internal(w, r, err)
		return false
	}
	if until != nil {
		s := retryIn(until)
		w.Header().Set("Retry-After", fmt.Sprint(s))
		writeError(w, http.StatusTooManyRequests, "vault_locked", fmt.Sprintf("Too many wrong PINs. Try again in %s", humanWait(s)))
		return false
	}
	writeError(w, http.StatusForbidden, "wrong_pin", fmt.Sprintf("Wrong PIN. %d tries left", vaultFreeTries-failed))
	return false
}

func humanWait(sec int) string {
	if sec >= 3600 {
		return fmt.Sprintf("%d h", (sec+3599)/3600)
	}
	return fmt.Sprintf("%d min", (sec+59)/60)
}

// POST /vault/unlock {pin} → 204 when right.
func (a *API) unlockVault(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Pin string `json:"pin"`
	}
	if !decode(w, r, 1<<10, &in) {
		return
	}
	user := userFrom(r).ID
	hash, failed, lockedUntil, err := a.loadVault(r.Context(), user)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	if hash == nil {
		writeError(w, http.StatusConflict, "vault_not_set", "Set a Vault PIN first")
		return
	}
	if a.checkPin(w, r, user, *hash, failed, lockedUntil, in.Pin) {
		w.WriteHeader(http.StatusNoContent)
	}
}

// PUT /vault/pin {pin, current?, password?}: set the first PIN, or change it
// with the current PIN, or reset a forgotten one with the account password.
func (a *API) setVaultPin(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Pin      string `json:"pin"`
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if !decode(w, r, 1<<10, &in) {
		return
	}
	if !pinRe.MatchString(in.Pin) {
		writeError(w, http.StatusBadRequest, "bad_pin", "The PIN must be 6 digits")
		return
	}
	user := userFrom(r).ID
	hash, failed, lockedUntil, err := a.loadVault(r.Context(), user)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	if hash != nil {
		switch {
		case in.Password != "":
			ok, err := a.auth.CheckUserPassword(r.Context(), user, in.Password)
			if err != nil {
				a.internal(w, r, err)
				return
			}
			if !ok {
				writeError(w, http.StatusForbidden, "wrong_password", "Wrong account password")
				return
			}
		case !a.checkPin(w, r, user, *hash, failed, lockedUntil, in.Current):
			return
		}
	}
	newHash, err := auth.HashPassword(in.Pin)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	if _, err := a.pool.Exec(r.Context(), `
		INSERT INTO user_vault (user_id, pin_hash) VALUES ($1, $2)
		ON CONFLICT (user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, failed = 0, locked_until = NULL, updated_at = now()`,
		user, newHash); err != nil {
		a.internal(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
