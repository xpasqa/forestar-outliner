// Package ai turns a bullet and its surroundings into suggested child bullets,
// using any OpenAI-compatible chat API the user configures (bring your own key).
//
// The model answers in JSON Lines, one suggestion per line, so each suggestion
// can be forwarded to the client as soon as its line is complete.
package ai

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

var ErrNotConfigured = errors.New("AI is not configured on this server")

// UpstreamError is a failure reported by the AI provider.
type UpstreamError struct {
	Status int
	Body   string
}

func (e *UpstreamError) Error() string {
	return fmt.Sprintf("AI provider returned %d: %s", e.Status, e.Body)
}

type Action string

const (
	Guide     Action = "guide"
	Breakdown Action = "breakdown"
	Explore   Action = "explore"
)

func (a Action) Valid() bool { return a == Guide || a == Breakdown || a == Explore }

type Child struct {
	Text     string `json:"text"`
	Done     bool   `json:"done,omitempty"`
	Todo     bool   `json:"todo,omitempty"`
	Priority int    `json:"priority,omitempty"`
}

// Context is what the client knows about the bullet.
type Context struct {
	Text     string   `json:"text"`
	Path     []string `json:"path"`
	Siblings []string `json:"siblings"`
	Children []Child  `json:"children"`
}

type Request struct {
	Action  Action  `json:"action"`
	Context Context `json:"context"`
	Variant int     `json:"variant"`
}

// Draft is one suggested bullet (with optional nested bullets).
type Draft struct {
	Text     string  `json:"text"`
	Todo     bool    `json:"todo,omitempty"`
	Priority int     `json:"priority,omitempty"`
	Children []Draft `json:"children,omitempty"`
}

type Usage struct {
	PromptTokens     int `json:"prompt_tokens"`
	CompletionTokens int `json:"completion_tokens"`
}

type Client struct {
	BaseURL string // the provider's OpenAI-compatible API base, e.g. https://api.example.com/v1
	APIKey  string
	Model   string
	HTTP    *http.Client
}

func (c *Client) Configured() bool {
	return c != nil && c.APIKey != "" && c.BaseURL != "" && c.Model != ""
}

const (
	maxDrafts      = 12
	maxChildren    = 8
	maxDraftLen    = 300
	requestTimeout = 90 * time.Second
)

// Stream asks the model for suggestions and calls emit for each one as soon as
// it is complete.
func (c *Client) Stream(ctx context.Context, req Request, emit func(Draft) error) (Usage, error) {
	var usage Usage
	if !c.Configured() {
		return usage, ErrNotConfigured
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()

	temp := 0.5
	if req.Variant > 0 {
		temp = 0.9
	}
	body, _ := json.Marshal(map[string]any{
		"model":          c.Model,
		"messages":       messages(req),
		"temperature":    temp,
		"max_tokens":     1200,
		"stream":         true,
		"stream_options": map[string]bool{"include_usage": true},
	})
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.BaseURL, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return usage, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Accept", "text/event-stream")
	httpReq.Header.Set("Authorization", "Bearer "+c.APIKey)

	hc := c.HTTP
	if hc == nil {
		hc = http.DefaultClient
	}
	res, err := hc.Do(httpReq)
	if err != nil {
		return usage, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 2048))
		return usage, &UpstreamError{Status: res.StatusCode, Body: strings.TrimSpace(string(b))}
	}

	var line strings.Builder // current JSON Lines line from the model
	emitted := 0
	flush := func() error {
		d, ok := parseDraft(line.String())
		line.Reset()
		if !ok || emitted >= maxDrafts {
			return nil
		}
		emitted++
		return emit(d)
	}

	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64*1024), 1<<20)
	for sc.Scan() {
		data, ok := strings.CutPrefix(sc.Text(), "data:")
		if !ok {
			continue
		}
		data = strings.TrimSpace(data)
		if data == "[DONE]" {
			break
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
			} `json:"choices"`
			Usage *Usage `json:"usage"`
		}
		if json.Unmarshal([]byte(data), &chunk) != nil {
			continue
		}
		if chunk.Usage != nil {
			usage = *chunk.Usage
		}
		for _, ch := range chunk.Choices {
			for _, r := range ch.Delta.Content {
				if r == '\n' {
					if err := flush(); err != nil {
						return usage, err
					}
					continue
				}
				line.WriteRune(r)
			}
		}
	}
	if err := sc.Err(); err != nil {
		return usage, err
	}
	if err := flush(); err != nil { // last line may lack a newline
		return usage, err
	}
	if emitted == 0 {
		return usage, errors.New("the AI returned no usable suggestions")
	}
	return usage, nil
}

// parseDraft accepts one model output line, tolerating list markers and code fences.
func parseDraft(raw string) (Draft, bool) {
	s := strings.TrimSpace(raw)
	s = strings.TrimLeft(s, "-*• ")
	if s == "" || strings.HasPrefix(s, "```") || !strings.HasPrefix(s, "{") {
		return Draft{}, false
	}
	var d Draft
	if json.Unmarshal([]byte(s), &d) != nil {
		return Draft{}, false
	}
	return clean(d, 0)
}

func clean(d Draft, depth int) (Draft, bool) {
	d.Text = strings.TrimSpace(d.Text)
	if d.Text == "" {
		return d, false
	}
	if r := []rune(d.Text); len(r) > maxDraftLen {
		d.Text = string(r[:maxDraftLen])
	}
	if d.Priority < 1 || d.Priority > 4 {
		d.Priority = 0
	}
	if depth >= 2 {
		d.Children = nil
	}
	kids := d.Children[:0]
	for _, c := range d.Children {
		if len(kids) >= maxChildren {
			break
		}
		if cc, ok := clean(c, depth+1); ok {
			kids = append(kids, cc)
		}
	}
	d.Children = kids
	return d, true
}

const systemPrompt = `You are the assistant inside Forestar, an outliner with todos and projects.
You answer ONLY in JSON Lines: one JSON object per line, nothing else.
Each object: {"text": string, "todo": boolean (optional), "priority": 1-4 (optional, 1 = most urgent), "children": [objects of the same shape] (optional)}.
Rules:
- No prose, no markdown, no code fences, no numbering or bullets inside "text".
- Write in the same language as the user's bullet text.
- Keep each "text" short and concrete (under 100 characters).
- Do not repeat items the bullet already has as children.`

func messages(req Request) []map[string]string {
	var task string
	switch req.Action {
	case Breakdown:
		task = `Break the bullet into 3 to 7 concrete, actionable subtasks in a sensible order.
Each line is a subtask with "todo": true. Give "priority": 1 to at most one subtask, the one to do first. No "children".`
	case Explore:
		task = `Help the user think the bullet through. Output 2 to 4 lines, each a group such as questions to answer, other angles, or risks and assumptions (name the groups in the user's language).
Each group has 2 to 4 "children" with specific, thought-provoking points. These are not todos.`
	default: // guide
		task = `Guide the user on what to do next, considering which children are done or open and their priorities.
Output exactly one line: a short heading (for example "Guidance", in the user's language) with 3 to 6 "children".
The first child is the single next step, with "todo": true and "priority": 1. Other children are short, practical advice.`
	}
	if req.Variant > 0 {
		task += fmt.Sprintf("\nThis is attempt %d: give a noticeably different take than a typical first answer.", req.Variant+1)
	}

	ctx, _ := json.Marshal(req.Context)
	return []map[string]string{
		{"role": "system", "content": systemPrompt},
		{"role": "user", "content": task + "\n\nBullet and its context (JSON):\n" + string(ctx)},
	}
}
