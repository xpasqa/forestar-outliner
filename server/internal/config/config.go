// Package config reads server settings from the environment.
package config

import (
	"errors"
	"os"
	"strconv"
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

	// OpenAI-compatible AI provider (SumoPod by default). Empty key disables AI.
	AIBaseURL    string
	AIAPIKey     string
	AIModel      string
	AIDailyLimit int
}

func (c Config) Dev() bool { return c.Env == "dev" }

func Load() (Config, error) {
	c := Config{
		Env:            env("FORESTAR_ENV", "dev"),
		Addr:           env("FORESTAR_ADDR", ":8080"),
		DatabaseURL:    os.Getenv("DATABASE_URL"),
		BaseURL:        strings.TrimRight(env("FORESTAR_BASE_URL", "http://localhost:1420"), "/"),
		AllowedOrigins: splitList(env("FORESTAR_ALLOWED_ORIGINS", "http://localhost:1420")),
		SessionTTL:     30 * 24 * time.Hour,
		LoginTokenTTL:  15 * time.Minute,
		TrustProxy:     os.Getenv("FORESTAR_TRUST_PROXY") == "true",
		AIBaseURL:      env("FORESTAR_AI_BASE_URL", "https://ai.sumopod.com/v1"),
		AIAPIKey:       env("SUMOPOD_API_KEY", os.Getenv("FORESTAR_AI_API_KEY")),
		AIModel:        env("FORESTAR_AI_MODEL", "gpt-4o-mini"),
		AIDailyLimit:   200,
	}
	if v := os.Getenv("FORESTAR_AI_DAILY_LIMIT"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 {
			return c, errors.New("FORESTAR_AI_DAILY_LIMIT must be a non-negative integer")
		}
		c.AIDailyLimit = n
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
