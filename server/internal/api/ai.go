package api

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"time"

	"github.com/xpasqa/forestar-outliner/server/internal/ai"
)

// aiSuggest streams AI suggestions for a bullet as Server-Sent Events,
// using the user's own AI key:
//
//	event: draft  data: {"text": ..., "todo": ..., "children": [...]}   (repeated)
//	event: done   data: {}
//	event: error  data: {"code": ..., "message": ...}
func (a *API) aiSuggest(w http.ResponseWriter, r *http.Request) {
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
	client, ok := a.aiClientOr(w, r)
	if !ok {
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
	usage, err := client.Stream(r.Context(), req, func(d ai.Draft) error { return send("draft", d) })
	slog.Info("ai", "request_id", r.Context().Value(keyRequestID), "action", req.Action, "ms", time.Since(start).Milliseconds(),
		"prompt_tokens", usage.PromptTokens, "completion_tokens", usage.CompletionTokens, "err", err)
	if err != nil {
		if r.Context().Err() != nil {
			return // client cancelled
		}
		code, msg, _ := aiErrorInfo(err)
		_ = send("error", map[string]string{"code": code, "message": msg})
		return
	}
	a.recordAIUsage(r.Context(), u.ID, usage)
	_ = send("done", map[string]any{})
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
	if len(req.Conversation) > 0 && req.Action != ai.Guide {
		return "a conversation is only used with guide"
	}
	return validateMessages(req.Conversation)
}

// Limits for a Guide chat: enough for a real conversation, bounded cost.
const (
	maxChatTurns   = 40
	maxChatMessage = 4000
	maxChatTotal   = 40000
)

func validateMessages(msgs []ai.Message) string {
	if len(msgs) > maxChatTurns {
		return "conversation too long, start a new one"
	}
	total := 0
	for _, m := range msgs {
		if m.Role != "user" && m.Role != "assistant" {
			return "message role must be user or assistant"
		}
		if len(m.Content) > maxChatMessage {
			return "message too long"
		}
		total += len(m.Content)
	}
	if total > maxChatTotal {
		return "conversation too long, start a new one"
	}
	return ""
}

var homeDateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func validateHome(req ai.HomeRequest) string {
	switch {
	case !homeDateRe.MatchString(req.Today):
		return "today must be YYYY-MM-DD"
	case len(req.Messages) == 0:
		return "say something first"
	case len(req.Name) > 80:
		return "name too long"
	case len(req.Trunks) > 100 || len(req.Tasks) > 200:
		return "too much context"
	}
	for _, t := range req.Trunks {
		if len(t) > 200 {
			return "context item too long"
		}
	}
	for _, t := range req.Tasks {
		if len(t.Text) > 300 || len(t.Trunk) > 200 || len(t.Due) > 10 {
			return "context item too long"
		}
	}
	return validateMessages(req.Messages)
}

// aiHome streams the Home assistant's next turn as Server-Sent Events (same
// events as aiChat).
func (a *API) aiHome(w http.ResponseWriter, r *http.Request) {
	var req ai.HomeRequest
	a.streamChat(w, r, &req, func() string { return validateHome(req) }, func(c *ai.Client, emit func(string) error) (ai.Usage, error) {
		return c.Home(r.Context(), req, emit)
	}, "home", func() int { return len(req.Messages) })
}

// aiChat streams the planning coach's next turn as Server-Sent Events:
//
//	event: delta  data: {"text": ...}   (repeated)
//	event: done   data: {}
//	event: error  data: {"code": ..., "message": ...}
func (a *API) aiChat(w http.ResponseWriter, r *http.Request) {
	var req ai.ChatRequest
	a.streamChat(w, r, &req, func() string {
		if msg := validateAI(ai.Request{Action: ai.Guide, Context: req.Context}); msg != "" {
			return msg
		}
		return validateMessages(req.Messages)
	}, func(c *ai.Client, emit func(string) error) (ai.Usage, error) {
		return c.Chat(r.Context(), req, emit)
	}, "chat", func() int { return len(req.Messages) })
}

// streamChat decodes into req, validates it, then streams the model's text as
// SSE "delta" events followed by "done" (or "error").
func (a *API) streamChat(w http.ResponseWriter, r *http.Request, req any, validate func() string,
	run func(*ai.Client, func(string) error) (ai.Usage, error), name string, turns func() int) {
	u := userFrom(r)
	if !a.aiUser.allow(u.ID.String()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many AI requests, wait a moment")
		return
	}
	if !decode(w, r, maxJSONBody, req) {
		return
	}
	if msg := validate(); msg != "" {
		writeError(w, http.StatusBadRequest, "invalid_request", msg)
		return
	}
	client, ok := a.aiClientOr(w, r)
	if !ok {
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
	usage, err := run(client, func(t string) error { return send("delta", map[string]string{"text": t}) })
	slog.Info("ai", "request_id", r.Context().Value(keyRequestID), "action", name, "turns", turns(), "ms", time.Since(start).Milliseconds(),
		"prompt_tokens", usage.PromptTokens, "completion_tokens", usage.CompletionTokens, "err", err)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		code, msg, _ := aiErrorInfo(err)
		_ = send("error", map[string]string{"code": code, "message": msg})
		return
	}
	a.recordAIUsage(r.Context(), u.ID, usage)
	_ = send("done", map[string]any{})
}
