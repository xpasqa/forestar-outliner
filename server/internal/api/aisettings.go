package api

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/xpasqa/forestar/server/internal/ai"
)

// Bring your own key: every user plugs in their own OpenAI-compatible provider.
// The key is stored encrypted and never sent back to any client.

var (
	errNoAIKey     = errors.New("no AI key")
	errNoSecretKey = errors.New("server has no FORESTAR_SECRET_KEY")
	modelRe        = regexp.MustCompile(`^[A-Za-z0-9._:/@-]{1,100}$`)
)

type aiSettingsView struct {
	Configured bool   `json:"configured"`
	BaseURL    string `json:"baseUrl"`
	Model      string `json:"model"`
	KeyHint    string `json:"keyHint,omitempty"`
}

type aiSettingsInput struct {
	BaseURL string `json:"baseUrl"`
	Model   string `json:"model"`
	// APIKey may be empty on update to keep the saved key.
	APIKey string `json:"apiKey"`
}

// aiFor builds an AI client from the user's saved settings.
func (a *API) aiFor(ctx context.Context, user uuid.UUID) (*ai.Client, error) {
	if a.secrets == nil {
		return nil, errNoSecretKey
	}
	var baseURL, model string
	var sealed []byte
	err := a.pool.QueryRow(ctx, `SELECT base_url, model, key_ciphertext FROM user_ai_settings WHERE user_id = $1`, user).
		Scan(&baseURL, &model, &sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errNoAIKey
	}
	if err != nil {
		return nil, err
	}
	key, err := a.secrets.Open(sealed, user[:])
	if err != nil {
		return nil, err
	}
	return &ai.Client{BaseURL: baseURL, APIKey: string(key), Model: model, HTTP: a.aiHTTP}, nil
}

// aiClientOr writes the right error when the user has no usable AI setup.
func (a *API) aiClientOr(w http.ResponseWriter, r *http.Request) (*ai.Client, bool) {
	c, err := a.aiFor(r.Context(), userFrom(r).ID)
	switch {
	case errors.Is(err, errNoAIKey), errors.Is(err, errNoSecretKey):
		writeError(w, http.StatusServiceUnavailable, "ai_not_configured", "Add your AI key in Settings to use AI")
		return nil, false
	case err != nil:
		a.internal(w, r, err)
		return nil, false
	}
	return c, true
}

func keyHint(key string) string {
	if len(key) <= 8 {
		return "…"
	}
	prefix := ""
	if i := strings.Index(key, "-"); i > 0 && i <= 4 {
		prefix = key[:i+1]
	}
	return prefix + "…" + key[len(key)-4:]
}

func (a *API) getAISettings(w http.ResponseWriter, r *http.Request) {
	v := aiSettingsView{BaseURL: ai.DefaultBaseURL, Model: ai.DefaultModel}
	err := a.pool.QueryRow(r.Context(), `SELECT base_url, model, key_hint FROM user_ai_settings WHERE user_id = $1`, userFrom(r).ID).
		Scan(&v.BaseURL, &v.Model, &v.KeyHint)
	if err == nil {
		v.Configured = true
	} else if !errors.Is(err, pgx.ErrNoRows) {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// resolveInput validates input and fills in the saved key when none was given.
func (a *API) resolveInput(w http.ResponseWriter, r *http.Request) (*ai.Client, bool) {
	var in aiSettingsInput
	if !decode(w, r, maxJSONBody, &in) {
		return nil, false
	}
	baseURL, err := ai.ValidateBaseURL(in.BaseURL, a.cfg.AIAllowPrivate)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_base_url", err.Error())
		return nil, false
	}
	model := strings.TrimSpace(in.Model)
	if model == "" {
		model = ai.DefaultModel
	}
	if !modelRe.MatchString(model) {
		writeError(w, http.StatusBadRequest, "invalid_model", "Model names use letters, numbers and . _ - : /")
		return nil, false
	}
	key := strings.TrimSpace(in.APIKey)
	if key != "" && (len(key) < 8 || len(key) > 300 || strings.ContainsAny(key, " \t\r\n")) {
		writeError(w, http.StatusBadRequest, "invalid_key", "That doesn't look like an API key")
		return nil, false
	}
	if key == "" {
		saved, err := a.aiFor(r.Context(), userFrom(r).ID)
		switch {
		case errors.Is(err, errNoAIKey):
			writeError(w, http.StatusBadRequest, "missing_key", "Enter your API key")
			return nil, false
		case errors.Is(err, errNoSecretKey):
			writeError(w, http.StatusServiceUnavailable, "byok_disabled", "The server can't store AI keys yet (FORESTAR_SECRET_KEY is not set)")
			return nil, false
		case err != nil:
			a.internal(w, r, err)
			return nil, false
		}
		key = saved.APIKey
	}
	return &ai.Client{BaseURL: baseURL, APIKey: key, Model: model, HTTP: a.aiHTTP}, true
}

func (a *API) putAISettings(w http.ResponseWriter, r *http.Request) {
	if a.secrets == nil {
		writeError(w, http.StatusServiceUnavailable, "byok_disabled", "The server can't store AI keys yet (FORESTAR_SECRET_KEY is not set)")
		return
	}
	c, ok := a.resolveInput(w, r)
	if !ok {
		return
	}
	u := userFrom(r).ID
	sealed, err := a.secrets.Seal([]byte(c.APIKey), u[:])
	if err != nil {
		a.internal(w, r, err)
		return
	}
	hint := keyHint(c.APIKey)
	if _, err := a.pool.Exec(r.Context(), `
		INSERT INTO user_ai_settings (user_id, base_url, model, key_ciphertext, key_hint)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (user_id) DO UPDATE SET base_url = EXCLUDED.base_url, model = EXCLUDED.model,
			key_ciphertext = EXCLUDED.key_ciphertext, key_hint = EXCLUDED.key_hint, updated_at = now()`,
		u, c.BaseURL, c.Model, sealed, hint); err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, aiSettingsView{Configured: true, BaseURL: c.BaseURL, Model: c.Model, KeyHint: hint})
}

func (a *API) deleteAISettings(w http.ResponseWriter, r *http.Request) {
	if _, err := a.pool.Exec(r.Context(), `DELETE FROM user_ai_settings WHERE user_id = $1`, userFrom(r).ID); err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, aiSettingsView{BaseURL: ai.DefaultBaseURL, Model: ai.DefaultModel})
}

// testAISettings tries the given (or saved) settings with a tiny request.
func (a *API) testAISettings(w http.ResponseWriter, r *http.Request) {
	if !a.aiUser.allow(userFrom(r).ID.String()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many AI requests, wait a moment")
		return
	}
	c, ok := a.resolveInput(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	if err := c.Ping(ctx); err != nil {
		msg := ai.ProviderMessage(err)
		if msg == "" {
			msg = "Couldn't reach the AI provider. Check the URL."
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "message": msg})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
