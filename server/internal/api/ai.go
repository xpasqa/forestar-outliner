package api

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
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

// aiChat streams the planning coach's next turn as Server-Sent Events:
//
//	event: delta  data: {"text": ...}   (repeated)
//	event: done   data: {}
//	event: error  data: {"code": ..., "message": ...}
func (a *API) aiChat(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r)
	if !a.aiUser.allow(u.ID.String()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many AI requests, wait a moment")
		return
	}
	var req ai.ChatRequest
	if !decode(w, r, maxJSONBody, &req) {
		return
	}
	msg := validateAI(ai.Request{Action: ai.Guide, Context: req.Context})
	if msg == "" {
		msg = validateMessages(req.Messages)
	}
	if msg != "" {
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
	usage, err := client.Chat(r.Context(), req, func(t string) error { return send("delta", map[string]string{"text": t}) })
	slog.Info("ai", "request_id", r.Context().Value(keyRequestID), "action", "chat", "turns", len(req.Messages), "ms", time.Since(start).Milliseconds(),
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
