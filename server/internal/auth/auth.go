// Package auth implements email + password accounts and opaque sessions.
//
// Passwords are hashed with argon2id. Session tokens are 32 random bytes, sent to the client base64url-encoded. Only their
// SHA-256 hash is stored, so a database leak does not leak usable tokens.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrInvalidEmail = errors.New("invalid email")
	ErrNoSession    = errors.New("not signed in")
)

type User struct {
	ID    uuid.UUID `json:"id"`
	Email string    `json:"email"`
}

type Service struct {
	Pool       *pgxpool.Pool
	SessionTTL time.Duration
}

func NormalizeEmail(raw string) (string, error) {
	e := strings.ToLower(strings.TrimSpace(raw))
	if len(e) < 3 || len(e) > 254 {
		return "", ErrInvalidEmail
	}
	addr, err := mail.ParseAddress(e)
	if err != nil || addr.Address != e || !strings.Contains(e[strings.LastIndex(e, "@")+1:], ".") {
		return "", ErrInvalidEmail
	}
	return e, nil
}

// Authenticate resolves a session token. Sessions slide: activity extends them,
// refreshed at most once an hour to keep reads cheap.
func (s *Service) Authenticate(ctx context.Context, token string) (User, error) {
	hash, ok := hashToken(token)
	if !ok {
		return User{}, ErrNoSession
	}
	var u User
	var lastSeen time.Time
	err := s.Pool.QueryRow(ctx, `
		SELECT u.id, u.email, s.last_seen_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now()`, hash).Scan(&u.ID, &u.Email, &lastSeen)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNoSession
	}
	if err != nil {
		return User{}, err
	}
	if time.Since(lastSeen) > time.Hour {
		_, err := s.Pool.Exec(ctx, `
			UPDATE sessions SET last_seen_at = now(), expires_at = now() + $2::interval
			WHERE token_hash = $1`, hash, fmt.Sprintf("%d seconds", int(s.SessionTTL.Seconds())))
		if err != nil {
			slog.Warn("session refresh failed", "err", err)
		}
	}
	return u, nil
}

func (s *Service) Logout(ctx context.Context, token string) error {
	hash, ok := hashToken(token)
	if !ok {
		return nil
	}
	_, err := s.Pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, hash)
	return err
}

// Cleanup removes expired tokens and sessions. Run it periodically.
func (s *Service) Cleanup(ctx context.Context) error {
	if _, err := s.Pool.Exec(ctx, `DELETE FROM login_tokens WHERE expires_at < now() - interval '1 day'`); err != nil {
		return err
	}
	_, err := s.Pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at < now()`)
	return err
}

// CreateWorkspace creates a workspace owned by userID inside tx.
func CreateWorkspace(ctx context.Context, tx pgx.Tx, userID uuid.UUID, name string) (uuid.UUID, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return id, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspaces (id, name) VALUES ($1, $2)`, id, name); err != nil {
		return id, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, id, userID)
	return id, err
}

func newToken() (token string, hash []byte, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", nil, err
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	sum := sha256.Sum256(b)
	return token, sum[:], nil
}

func hashToken(token string) ([]byte, bool) {
	b, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil || len(b) != 32 {
		return nil, false
	}
	sum := sha256.Sum256(b)
	return sum[:], true
}
