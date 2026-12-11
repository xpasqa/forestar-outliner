package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/xpasqa/forestar-outliner/server/internal/ai"

	"github.com/google/uuid"
)

// aiJSON runs a one-shot AI call with the user's own key: per-user rate
// limit, usage accounting and friendly errors.
func aiJSON[Req any, Res any](a *API, w http.ResponseWriter, r *http.Request, validate func(*Req) string, call func(*ai.Client, context.Context, Req) (Res, ai.Usage, error)) {
	u := userFrom(r)
	if !a.aiUser.allow(u.ID.String()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many AI requests, wait a moment")
		return
	}
	var req Req
	if !decode(w, r, maxJSONBody, &req) {
		return
	}
	if msg := validate(&req); msg != "" {
		writeError(w, http.StatusBadRequest, "invalid_request", msg)
		return
	}
	client, ok := a.aiClientOr(w, r)
	if !ok {
		return
	}

	res, usage, err := call(client, r.Context(), req)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		code, msg, status := aiErrorInfo(err)
		slog.Warn("ai call failed", "path", r.URL.Path, "err", err)
		writeError(w, status, code, msg)
		return
	}
	a.recordAIUsage(r.Context(), u.ID, usage)
	writeJSON(w, http.StatusOK, map[string]any{"result": res})
}

// recordAIUsage counts a successful request and its tokens (for the user's own insight; no quota).
func (a *API) recordAIUsage(ctx context.Context, user uuid.UUID, u ai.Usage) {
	if _, err := a.pool.Exec(ctx, `
		INSERT INTO ai_usage (user_id, day, requests, prompt_tokens, completion_tokens)
		VALUES ($1, current_date, 1, $2, $3)
		ON CONFLICT (user_id, day) DO UPDATE SET requests = ai_usage.requests + 1,
			prompt_tokens = ai_usage.prompt_tokens + EXCLUDED.prompt_tokens,
			completion_tokens = ai_usage.completion_tokens + EXCLUDED.completion_tokens`,
		user, u.PromptTokens, u.CompletionTokens); err != nil {
		slog.Warn("ai usage update failed", "err", err)
	}
}

func aiErrorInfo(err error) (code, msg string, status int) {
	var up *ai.UpstreamError
	if errors.As(err, &up) {
		switch {
		case up.Status == http.StatusUnauthorized || up.Status == http.StatusForbidden:
			return "ai_key_rejected", "Your AI provider refused the key. Check it in Settings.", http.StatusBadGateway
		case up.Status == http.StatusTooManyRequests:
			return "ai_busy", "Your AI provider is busy or out of credit. Try again later.", http.StatusServiceUnavailable
		case up.Status == http.StatusNotFound || up.Status == http.StatusBadRequest:
			if m := ai.ProviderMessage(err); m != "" {
				return "ai_failed", "AI provider: " + m, http.StatusBadGateway
			}
		}
	}
	return "ai_failed", "The AI could not answer. Try again.", http.StatusBadGateway
}

func validDate(s string) bool { return len(s) == 10 && s[4] == '-' && s[7] == '-' }

func (a *API) aiParse(w http.ResponseWriter, r *http.Request) {
	aiJSON(a, w, r, func(req *ai.ParseRequest) string {
		req.Text = strings.TrimSpace(req.Text)
		switch {
		case req.Text == "" || len(req.Text) > 1000:
			return "text must be 1-1000 characters"
		case !validDate(req.Today):
			return "today must be YYYY-MM-DD"
		case len(req.Projects) > 200:
			return "too many projects"
		}
		return ""
	}, (*ai.Client).Parse)
}

func (a *API) aiFocus(w http.ResponseWriter, r *http.Request) {
	aiJSON(a, w, r, func(req *ai.FocusRequest) string {
		switch {
		case !validDate(req.Today):
			return "today must be YYYY-MM-DD"
		case len(req.Tasks) == 0:
			return "no tasks"
		case len(req.Tasks) > 200:
			return "at most 200 tasks"
		}
		for _, t := range req.Tasks {
			if len(t.Text) > 500 || len(t.ID) > 64 || len(t.Project) > 500 {
				return "task too long"
			}
		}
		return ""
	}, (*ai.Client).Focus)
}

func (a *API) aiTriage(w http.ResponseWriter, r *http.Request) {
	aiJSON(a, w, r, func(req *ai.TriageRequest) string {
		switch {
		case len(req.Tasks) == 0 || len(req.Projects) == 0:
			return "need tasks and projects"
		case len(req.Tasks) > 100 || len(req.Projects) > 200:
			return "too many items"
		}
		for _, t := range req.Tasks {
			if len(t.Text) > 500 || len(t.ID) > 64 {
				return "task too long"
			}
		}
		for _, p := range req.Projects {
			if len(p.Name) > 500 || len(p.ID) > 64 {
				return "project too long"
			}
		}
		return ""
	}, (*ai.Client).Triage)
}
