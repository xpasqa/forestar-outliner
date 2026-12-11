// Package config reads server settings from the environment.
package config

import (
	"errors"
	"os"
	"strings"
	"time"
)

type Config struct {
	Env         string // "dev" or "prod"
	Addr        string
	DatabaseURL string
	// BaseURL is where the web app is served; magic links point here.
	BaseURL string
	// AllowedOrigins may call the API cross-origin with credentials (e.g. the Vite dev server).
	AllowedOrigins []string
	SessionTTL     time.Duration
	LoginTokenTTL  time.Duration
	// TrustProxy uses X-Forwarded-For for client IPs. Enable only behind a proxy you control.
	TrustProxy bool

	// SecretKey encrypts users' AI keys at rest (base64, 32 bytes). Empty disables bring-your-own-key.
	SecretKey string
	// AIAllowPrivate lets users point AI at private/loopback addresses (a local
	// model, tests). Keep false on a public server: it guards against SSRF.
	AIAllowPrivate bool
	// RealtimePostgres fans live updates out through Postgres LISTEN/NOTIFY,
	// needed only when several API instances run. Off: in-process (one instance).
	RealtimePostgres bool
	// WebDir, when set, is the built web app (vite dist) served at / and /app/.
	WebDir string
}

func (c Config) Dev() bool { return c.Env == "dev" }

func Load() (Config, error) {
	c := Config{
		Env:              env("FORESTAR_ENV", "dev"),
		Addr:             env("FORESTAR_ADDR", ":8080"),
		DatabaseURL:      os.Getenv("DATABASE_URL"),
		BaseURL:          strings.TrimRight(env("FORESTAR_BASE_URL", "http://localhost:1420"), "/"),
		AllowedOrigins:   splitList(env("FORESTAR_ALLOWED_ORIGINS", "http://localhost:1420")),
		SessionTTL:       30 * 24 * time.Hour,
		LoginTokenTTL:    15 * time.Minute,
		TrustProxy:       os.Getenv("FORESTAR_TRUST_PROXY") == "true",
		SecretKey:        os.Getenv("FORESTAR_SECRET_KEY"),
		AIAllowPrivate:   os.Getenv("FORESTAR_AI_ALLOW_PRIVATE") == "true",
		RealtimePostgres: os.Getenv("FORESTAR_REALTIME") == "postgres",
		WebDir:           os.Getenv("FORESTAR_WEB_DIR"),
	}
	if c.DatabaseURL == "" {
		return c, errors.New("DATABASE_URL is required")
	}
	if c.Env != "dev" && c.Env != "prod" {
		return c, errors.New(`FORESTAR_ENV must be "dev" or "prod"`)
	}
	return c, nil
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
