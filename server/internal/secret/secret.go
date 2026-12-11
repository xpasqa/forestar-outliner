// Package secret encrypts small values (users' AI API keys) at rest with
// AES-256-GCM. The master key comes from FORESTAR_SECRET_KEY and never touches
// the database, so a database leak alone does not reveal anyone's keys.
package secret

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"
)

const version byte = 1

type Box struct{ aead cipher.AEAD }

// New takes a base64-encoded 32-byte key (standard or URL alphabet).
func New(b64 string) (*Box, error) {
	b64 = strings.TrimSpace(b64)
	key, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		key, err = base64.RawURLEncoding.DecodeString(strings.TrimRight(b64, "="))
	}
	if err != nil || len(key) != 32 {
		return nil, errors.New("FORESTAR_SECRET_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32)")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Box{aead: aead}, nil
}

// Seal encrypts plain. aad binds the ciphertext to its owner (e.g. the user id),
// so a value copied to another row will not decrypt.
func (b *Box) Seal(plain, aad []byte) ([]byte, error) {
	nonce := make([]byte, b.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	out := append([]byte{version}, nonce...)
	return b.aead.Seal(out, nonce, plain, aad), nil
}

func (b *Box) Open(sealed, aad []byte) ([]byte, error) {
	n := b.aead.NonceSize()
	if len(sealed) < 1+n || sealed[0] != version {
		return nil, errors.New("unknown ciphertext format")
	}
	return b.aead.Open(nil, sealed[1:1+n], sealed[1+n:], aad)
}
