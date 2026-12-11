package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/xpasqa/forestar/server/internal/ai"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// aiJSON runs a one-shot AI call with the same checks as streaming suggestions:
// AI configured, per-user rate limit, daily quota (refunded on failure), usage
// accounting, and friendly errors.
func aiJSON[Req any, Res any](a *API, w http.ResponseWriter, r *http.Request, validate func(*Req) string, call func(context.Context, Req) (Res, ai.Usage, error)) {
	if !a.ai.Configured() {
		writeError(w, http.StatusServiceUnavailable, "ai_not_configured", "AI is not set up on this server")
		return
	}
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
	used, ok := a.takeAIQuota(w, r, u.ID)
	if !ok {
		return
	}

	res, usage, err := call(r.Context(), req)
	a.recordAIUsage(r.Context(), u.ID, usage)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		a.refundAIQuota(r.Context(), u.ID)
		code, msg, status := aiErrorInfo(err)
		slog.Warn("ai call failed", "path", r.URL.Path, "err", err)
		writeError(w, status, code, msg)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"result": res, "remaining": max(a.cfg.AIDailyLimit-used, 0)})
}

func (a *API) takeAIQuota(w http.ResponseWriter, r *http.Request, user uuid.UUID) (int, bool) {
	var used int
	err := a.pool.QueryRow(r.Context(), `
		INSERT INTO ai_usage (user_id, day, requests) VALUES ($1, current_date, 1)
		ON CONFLICT (user_id, day) DO UPDATE SET requests = ai_usage.requests + 1
		WHERE ai_usage.requests < $2
		RETURNING requests`, user, a.cfg.AIDailyLimit).Scan(&used)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusTooManyRequests, "quota_exceeded", fmt.Sprintf("Daily AI limit reached (%d). It resets tomorrow.", a.cfg.AIDailyLimit))
		return 0, false
	}
	if err != nil {
		a.internal(w, r, err)
		return 0, false
	}
	return used, true
}

func (a *API) refundAIQuota(ctx context.Context, user uuid.UUID) {
	if _, err := a.pool.Exec(ctx, `
		UPDATE ai_usage SET requests = greatest(requests - 1, 0)
		WHERE user_id = $1 AND day = current_date`, user); err != nil {
		slog.Warn("ai quota refund failed", "err", err)
	}
}

func (a *API) recordAIUsage(ctx context.Context, user uuid.UUID, u ai.Usage) {
	if u.PromptTokens+u.CompletionTokens == 0 {
		return
	}
	if _, err := a.pool.Exec(ctx, `
		UPDATE ai_usage SET prompt_tokens = prompt_tokens + $2, completion_tokens = completion_tokens + $3
		WHERE user_id = $1 AND day = current_date`, user, u.PromptTokens, u.CompletionTokens); err != nil {
		slog.Warn("ai usage update failed", "err", err)
	}
}

func aiErrorInfo(err error) (code, msg string, status int) {
	var up *ai.UpstreamError
	if errors.As(err, &up) {
		switch {
		case up.Status == http.StatusUnauthorized || up.Status == http.StatusForbidden:
			return "ai_misconfigured", "The server's AI key was refused.", http.StatusBadGateway
		case up.Status == http.StatusTooManyRequests:
			return "ai_busy", "The AI service is busy or out of budget. Try again later.", http.StatusServiceUnavailable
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
	}, a.ai.Parse)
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
	}, a.ai.Focus)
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
	}, a.ai.Triage)
}
