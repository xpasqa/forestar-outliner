package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/argon2"
)

var (
	ErrWrongCredentials = errors.New("wrong email or password")
	ErrEmailTaken       = errors.New("an account with this email already exists")
	ErrWeakPassword     = errors.New("password must be 8-256 characters")
)

// argon2id parameters (OWASP baseline: 19 MiB, 2 passes). Stored in each hash,
// so they can be raised later without breaking existing passwords.
const (
	argonTime    = 2
	argonMemory  = 19 * 1024
	argonThreads = 1
	argonKeyLen  = 32
)

func ValidatePassword(pw string) error {
	if n := len([]rune(pw)); n < 8 || n > 256 {
		return ErrWeakPassword
	}
	return nil
}

// HashPassword returns "argon2id$v=19$m=...,t=...,p=...$salt$key" (base64, no padding).
func HashPassword(pw string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(pw), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	b64 := base64.RawStdEncoding
	return fmt.Sprintf("argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, argonMemory, argonTime, argonThreads,
		b64.EncodeToString(salt), b64.EncodeToString(key)), nil
}

func checkPassword(pw, encoded string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 5 || parts[0] != "argon2id" {
		return false
	}
	var m, t uint32
	var p uint8
	if _, err := fmt.Sscanf(parts[2], "m=%d,t=%d,p=%d", &m, &t, &p); err != nil {
		return false
	}
	b64 := base64.RawStdEncoding
	salt, err1 := b64.DecodeString(parts[3])
	want, err2 := b64.DecodeString(parts[4])
	if err1 != nil || err2 != nil {
		return false
	}
	got := argon2.IDKey([]byte(pw), salt, t, m, p, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// CheckHash reports whether secret matches an encoded HashPassword value.
func CheckHash(secret, encoded string) bool { return checkPassword(secret, encoded) }

// CheckUserPassword reports whether pw is the user's account password.
func (s *Service) CheckUserPassword(ctx context.Context, user uuid.UUID, pw string) (bool, error) {
	var hash *string
	if err := s.Pool.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1`, user).Scan(&hash); err != nil {
		return false, err
	}
	return hash != nil && checkPassword(pw, *hash), nil
}

// A hash of a random password, compared against when the email is unknown so
// sign-in takes the same time whether or not an account exists.
var dummyHash, _ = HashPassword("dummy-password-for-timing")

// SignUp creates an account (and its first forest) and opens a session.
func (s *Service) SignUp(ctx context.Context, email, password, userAgent string) (User, string, error) {
	if err := ValidatePassword(password); err != nil {
		return User{}, "", err
	}
	hash, err := HashPassword(password)
	if err != nil {
		return User{}, "", err
	}
	id, err := uuid.NewV7()
	if err != nil {
		return User{}, "", err
	}
	u := User{ID: id, Email: email}
	var session string
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3) ON CONFLICT ((lower(email))) DO NOTHING`, id, email, hash)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrEmailTaken
		}
		if _, err := CreateWorkspace(ctx, tx, id, "My forest"); err != nil {
			return err
		}
		session, err = s.openSession(ctx, tx, id, userAgent)
		return err
	})
	if err != nil {
		return User{}, "", err
	}
	return u, session, nil
}

// SignIn checks the password and opens a session.
func (s *Service) SignIn(ctx context.Context, email, password, userAgent string) (User, string, error) {
	var u User
	var hash *string
	err := s.Pool.QueryRow(ctx, `SELECT id, email, password_hash FROM users WHERE lower(email) = lower($1)`, email).Scan(&u.ID, &u.Email, &hash)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && hash == nil) {
		checkPassword(password, dummyHash) // same cost as a real check
		return User{}, "", ErrWrongCredentials
	}
	if err != nil {
		return User{}, "", err
	}
	if !checkPassword(password, *hash) {
		return User{}, "", ErrWrongCredentials
	}
	var session string
	err = pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		var err error
		session, err = s.openSession(ctx, tx, u.ID, userAgent)
		return err
	})
	return u, session, err
}

// ChangePassword replaces the password after checking the current one, and
// signs out every other session.
func (s *Service) ChangePassword(ctx context.Context, user uuid.UUID, current, next, keepSession string) error {
	if err := ValidatePassword(next); err != nil {
		return err
	}
	var hash *string
	if err := s.Pool.QueryRow(ctx, `SELECT password_hash FROM users WHERE id = $1`, user).Scan(&hash); err != nil {
		return err
	}
	if hash == nil || !checkPassword(current, *hash) {
		return ErrWrongCredentials
	}
	newHash, err := HashPassword(next)
	if err != nil {
		return err
	}
	keep, _ := hashToken(keepSession)
	return pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE users SET password_hash = $2 WHERE id = $1`, user, newHash); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1 AND token_hash IS DISTINCT FROM $2`, user, keep)
		return err
	})
}

func (s *Service) openSession(ctx context.Context, tx pgx.Tx, user uuid.UUID, userAgent string) (string, error) {
	token, hash, err := newToken()
	if err != nil {
		return "", err
	}
	if len(userAgent) > 512 {
		userAgent = userAgent[:512]
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO sessions (token_hash, user_id, expires_at, user_agent)
		VALUES ($1, $2, now() + $3::interval, $4)`,
		hash, user, fmt.Sprintf("%d seconds", int(s.SessionTTL.Seconds())), userAgent)
	return token, err
}
