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
	// Conversation, when set (Guide only), is a coaching chat about the bullet;
	// the drafts then lay out the plan agreed in it.
	Conversation []Message `json:"conversation,omitempty"`
}

// Message is one turn of a Guide chat.
type Message struct {
	Role    string `json:"role"` // "user" or "assistant"
	Content string `json:"content"`
}

// HomeTask is one open todo the Home assistant can see.
type HomeTask struct {
	Text     string `json:"text"`
	Trunk    string `json:"trunk,omitempty"`
	Due      string `json:"due,omitempty"`
	Priority int    `json:"priority,omitempty"`
	Doing    bool   `json:"doing,omitempty"`
}

// HomeRequest asks the Home assistant for its next turn.
type HomeRequest struct {
	Today    string     `json:"today"` // YYYY-MM-DD, the user's local date
	Name     string     `json:"name,omitempty"`
	Trunks   []string   `json:"trunks"`
	Tasks    []HomeTask `json:"tasks"`
	Messages []Message  `json:"messages"`
}

// ChatRequest asks the coach for its next turn.
type ChatRequest struct {
	Context  Context   `json:"context"`
	Messages []Message `json:"messages"`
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
	temp := 0.5
	if req.Variant > 0 {
		temp = 0.9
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
	usage, err := c.complete(ctx, messages(req), temp, 1600, func(delta string) error {
		for _, r := range delta {
			if r == '\n' {
				if err := flush(); err != nil {
					return err
				}
				continue
			}
			line.WriteRune(r)
		}
		return nil
	})
	if err != nil {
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

// Home streams the Home assistant's next turn as plain text (with optional ACTION lines).
func (c *Client) Home(ctx context.Context, req HomeRequest, emit func(string) error) (Usage, error) {
	return c.complete(ctx, homeMessages(req), 0.6, 1100, emit)
}

// Chat streams the coach's next turn as plain text.
func (c *Client) Chat(ctx context.Context, req ChatRequest, emit func(string) error) (Usage, error) {
	return c.complete(ctx, chatMessages(req), 0.6, 900, emit)
}

// complete runs one streaming chat completion and passes each text delta to onDelta.
func (c *Client) complete(ctx context.Context, msgs []map[string]string, temp float64, maxTokens int, onDelta func(string) error) (Usage, error) {
	var usage Usage
	if !c.Configured() {
		return usage, ErrNotConfigured
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()

	body, _ := json.Marshal(map[string]any{
		"model":          c.Model,
		"messages":       msgs,
		"temperature":    temp,
		"max_tokens":     maxTokens,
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
			if ch.Delta.Content == "" {
				continue
			}
			if err := onDelta(ch.Delta.Content); err != nil {
				return usage, err
			}
		}
	}
	return usage, sc.Err()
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
		if len(req.Conversation) > 0 {
			task = `The conversation below is a coaching chat about this bullet. Turn the plan you and the user agreed on into an outline.
Output 1 to 4 lines, each a phase or part of the plan (a short heading), with 2 to 6 "children" each: concrete steps with "todo": true, in order.
Give "priority": 1 to the single first step. Use the user's own numbers, dates and constraints from the conversation. Steps may have their own "children" for detail.`
			break
		}
		task = `Guide the user on what to do next, considering which children are done or open and their priorities.
Output exactly one line: a short heading (for example "Guidance", in the user's language) with 3 to 6 "children".
The first child is the single next step, with "todo": true and "priority": 1. Other children are short, practical advice.`
	}
	if req.Variant > 0 {
		task += fmt.Sprintf("\nThis is attempt %d: give a noticeably different take than a typical first answer.", req.Variant+1)
	}

	ctx, _ := json.Marshal(req.Context)
	content := task + "\n\nBullet and its context (JSON):\n" + string(ctx)
	if len(req.Conversation) > 0 {
		var b strings.Builder
		for _, m := range req.Conversation {
			who := "User"
			if m.Role == "assistant" {
				who = "Coach"
			}
			fmt.Fprintf(&b, "%s: %s\n\n", who, m.Content)
		}
		content += "\n\nConversation:\n" + b.String()
	}
	return []map[string]string{
		{"role": "system", "content": systemPrompt},
		{"role": "user", "content": content},
	}
}

// PlanReady is the marker the coach puts on its own last line once it has
// proposed a complete plan; the apps hide it and offer to add the plan.
const PlanReady = "[[PLAN_READY]]"

const coachPrompt = `You are Forestar's planning coach. The user picked one bullet from their outline and asked you to guide them.
Have a short conversation to understand their situation, then help them reach a concrete plan they can act on.

How to talk:
- Write in the same language the user writes in (match the bullet's language at the start).
- First, ask 1 to 3 specific questions that matter for a good plan (their starting point, goal, deadline, constraints, resources). Never ask more than 3 at once.
- Keep each reply short: a sentence of reflection, then your questions or proposal. Plain text; short "-" lists are fine. No headings, no tables.
- Ask follow-up questions only while something important is still unknown. Do not interrogate.
- When you know enough, propose the plan: phases and concrete steps with numbers, timing and the first step. Then ask if it fits or what to change.
- When the user is happy with a proposed plan, or you have just proposed a complete plan, end your message with a line containing only ` + PlanReady + `.
- Never claim to add things to the outline yourself; the user does that with a button.`

func chatMessages(req ChatRequest) []map[string]string {
	ctx, _ := json.Marshal(req.Context)
	msgs := []map[string]string{
		{"role": "system", "content": coachPrompt + "\n\nThe bullet and its place in the outline (JSON):\n" + string(ctx)},
	}
	if len(req.Messages) == 0 {
		msgs = append(msgs, map[string]string{"role": "user", "content": "Guide me with this: " + req.Context.Text})
	}
	for _, m := range req.Messages {
		role := "user"
		if m.Role == "assistant" {
			role = "assistant"
		}
		msgs = append(msgs, map[string]string{"role": role, "content": m.Content})
	}
	return msgs
}

const homePrompt = `You are Forestar's assistant, on the user's Home page. Forestar is their outliner: top-level "trunks" are their projects; todos live inside them.
You can see their trunks and open todos (JSON below). Help them with whatever they bring:
- deciding what to do now (pick 1 to 3 todos, each with a one-line reason, using due dates, priorities and what is already in progress),
- planning or scheduling (a day, a week, a goal),
- brainstorming or thinking an idea through,
- anything else on their mind.

How to talk:
- Reply in the language the user writes in. Be warm, concise and concrete. Plain text; short "-" lists are fine; no headings or tables.
- Ask a short clarifying question when you need one, but do not interrogate.
- Use absolute dates. Today is in the JSON.

Proposing todos: when the user wants things added, scheduled or planned into their outline, end your reply with one line:
ACTION: {"type":"add_todos","trunk":"<an existing trunk name, or a short new one>","items":[{"text":"...","due":"YYYY-MM-DD","priority":1}]}
"due" and "priority" (1-4, 1 = most important) are optional. At most 10 items, each under 100 characters. Use several ACTION lines for several trunks.
Never say you added anything: the user adds it with a button.`

func homeMessages(req HomeRequest) []map[string]string {
	ctx, _ := json.Marshal(map[string]any{"today": req.Today, "name": req.Name, "trunks": req.Trunks, "openTodos": req.Tasks})
	msgs := []map[string]string{{"role": "system", "content": homePrompt + "\n\nTheir outline (JSON):\n" + string(ctx)}}
	for _, m := range req.Messages {
		role := "user"
		if m.Role == "assistant" {
			role = "assistant"
		}
		msgs = append(msgs, map[string]string{"role": role, "content": m.Content})
	}
	return msgs
}
