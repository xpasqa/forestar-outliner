package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/xpasqa/forestar/server/internal/ai"

	"github.com/jackc/pgx/v5"
)

// aiSuggest streams AI suggestions for a bullet as Server-Sent Events:
//
//	event: draft  data: {"text": ..., "todo": ..., "children": [...]}   (repeated)
//	event: done   data: {"remaining": 187}
//	event: error  data: {"code": ..., "message": ...}
func (a *API) aiSuggest(w http.ResponseWriter, r *http.Request) {
	if !a.ai.Configured() {
		writeError(w, http.StatusServiceUnavailable, "ai_not_configured", "AI is not set up on this server")
		return
	}
	u := userFrom(r)
	if !a.aiUser.allow(u.ID.String()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many AI requests, wait a moment")
		return
	}

	var req ai.Request
	if !decode(w, r, maxJSONBody, &req) {
		return
	}
	if msg := validateAI(req); msg != "" {
		writeError(w, http.StatusBadRequest, "invalid_request", msg)
		return
	}

	// Count the request against today's quota before spending money upstream.
	var used int
	err := a.pool.QueryRow(r.Context(), `
		INSERT INTO ai_usage (user_id, day, requests) VALUES ($1, current_date, 1)
		ON CONFLICT (user_id, day) DO UPDATE SET requests = ai_usage.requests + 1
		WHERE ai_usage.requests < $2
		RETURNING requests`, u.ID, a.cfg.AIDailyLimit).Scan(&used)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusTooManyRequests, "quota_exceeded", fmt.Sprintf("Daily AI limit reached (%d). It resets tomorrow.", a.cfg.AIDailyLimit))
		return
	}
	if err != nil {
		a.internal(w, r, err)
		return
	}

	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Now().Add(2 * time.Minute))
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	send := func(event string, v any) error {
		b, _ := json.Marshal(v)
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, b); err != nil {
			return err
		}
		return rc.Flush()
	}

	start := time.Now()
	usage, err := a.ai.Stream(r.Context(), req, func(d ai.Draft) error { return send("draft", d) })
	if usage.PromptTokens+usage.CompletionTokens > 0 {
		if _, uerr := a.pool.Exec(r.Context(), `
			UPDATE ai_usage SET prompt_tokens = prompt_tokens + $2, completion_tokens = completion_tokens + $3
			WHERE user_id = $1 AND day = current_date`, u.ID, usage.PromptTokens, usage.CompletionTokens); uerr != nil {
			slog.Warn("ai usage update failed", "err", uerr)
		}
	}
	slog.Info("ai", "request_id", r.Context().Value(keyRequestID), "action", req.Action, "ms", time.Since(start).Milliseconds(),
		"prompt_tokens", usage.PromptTokens, "completion_tokens", usage.CompletionTokens, "err", err)

	if err != nil {
		if r.Context().Err() != nil {
			return // client cancelled
		}
		// A failed answer does not count against the user's daily quota.
		if _, rerr := a.pool.Exec(r.Context(), `
			UPDATE ai_usage SET requests = greatest(requests - 1, 0)
			WHERE user_id = $1 AND day = current_date`, u.ID); rerr != nil {
			slog.Warn("ai quota refund failed", "err", rerr)
		}
		code, msg := "ai_failed", "The AI could not answer. Try again."
		var up *ai.UpstreamError
		if errors.As(err, &up) {
			slog.Warn("ai upstream error", "status", up.Status, "body", up.Body)
			switch {
			case up.Status == http.StatusUnauthorized || up.Status == http.StatusForbidden:
				code, msg = "ai_misconfigured", "The server's AI key was refused."
			case up.Status == http.StatusTooManyRequests:
				code, msg = "ai_busy", "The AI service is busy or out of budget. Try again later."
			}
		}
		_ = send("error", map[string]string{"code": code, "message": msg})
		return
	}
	_ = send("done", map[string]int{"remaining": max(a.cfg.AIDailyLimit-used, 0)})
}

func validateAI(req ai.Request) string {
	c := req.Context
	switch {
	case !req.Action.Valid():
		return "action must be guide, breakdown or explore"
	case req.Variant < 0 || req.Variant > 20:
		return "variant out of range"
	case len(c.Text) > 2000:
		return "bullet text too long"
	case len(c.Path) > 30 || len(c.Siblings) > 100 || len(c.Children) > 200:
		return "too much context"
	}
	for _, s := range append(append([]string{}, c.Path...), c.Siblings...) {
		if len(s) > 500 {
			return "context item too long"
		}
	}
	for _, ch := range c.Children {
		if len(ch.Text) > 500 {
			return "context item too long"
		}
	}
	return ""
}
