package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Complete asks for a single JSON object and decodes it into out.
func (c *Client) Complete(ctx context.Context, system, user string, maxTokens int, out any) (Usage, error) {
	var usage Usage
	if !c.Configured() {
		return usage, ErrNotConfigured
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()

	body, _ := json.Marshal(map[string]any{
		"model":           c.Model,
		"messages":        []map[string]string{{"role": "system", "content": system}, {"role": "user", "content": user}},
		"temperature":     0.2,
		"max_tokens":      maxTokens,
		"response_format": map[string]string{"type": "json_object"},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.BaseURL, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return usage, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.APIKey)
	hc := c.HTTP
	if hc == nil {
		hc = http.DefaultClient
	}
	res, err := hc.Do(req)
	if err != nil {
		return usage, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode != http.StatusOK {
		b := string(raw)
		if len(b) > 2048 {
			b = b[:2048]
		}
		return usage, &UpstreamError{Status: res.StatusCode, Body: strings.TrimSpace(b)}
	}
	var resp struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage Usage `json:"usage"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return usage, err
	}
	usage = resp.Usage
	if len(resp.Choices) == 0 {
		return usage, errors.New("empty AI response")
	}
	content := resp.Choices[0].Message.Content
	// Some models wrap JSON in prose or code fences: take the outermost object.
	start, end := strings.Index(content, "{"), strings.LastIndex(content, "}")
	if start < 0 || end <= start {
		return usage, errors.New("AI response had no JSON object")
	}
	if err := json.Unmarshal([]byte(content[start:end+1]), out); err != nil {
		return usage, errors.New("AI response was not valid JSON")
	}
	return usage, nil
}

var dateRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// ── Parse: free text → a tidy todo ──

type ParseRequest struct {
	Text     string   `json:"text"`
	Today    string   `json:"today"`    // YYYY-MM-DD in the user's time zone
	Projects []string `json:"projects"` // names the user already has
}

type ParseResult struct {
	Text     string  `json:"text"`
	Due      *string `json:"due"`
	Priority *int    `json:"priority"`
	Project  *string `json:"project"`
}

const parseSystem = `You turn a quick note into a todo for an outliner. Reply with one JSON object:
{"text": string, "due": "YYYY-MM-DD" or null, "priority": 1-4 or null, "project": string or null}
- "text": the task itself, short, in the user's language, with date/priority words removed. Keep names and specifics.
- "due": resolve relative dates ("besok", "tomorrow", "jumat", "next week", "tgl 20") against "today". null if none.
- "priority": 1 = urgent/important ("penting", "urgent", "asap"), 2 = high, 3 = normal, 4 = low. null if not stated.
- "project": exactly one name from "projects" when the note clearly belongs to it, else null. Never invent a project.
- If the note says a time of day, keep it in "text" (e.g. "Meeting tim jam 15:00").`

func (c *Client) Parse(ctx context.Context, req ParseRequest) (ParseResult, Usage, error) {
	in, _ := json.Marshal(req)
	var out ParseResult
	usage, err := c.Complete(ctx, parseSystem, string(in), 300, &out)
	if err != nil {
		return out, usage, err
	}
	out.Text = strings.TrimSpace(out.Text)
	if out.Text == "" {
		out.Text = strings.TrimSpace(req.Text)
	}
	if r := []rune(out.Text); len(r) > maxDraftLen {
		out.Text = string(r[:maxDraftLen])
	}
	if out.Due != nil {
		if _, err := time.Parse("2006-01-02", *out.Due); err != nil || !dateRe.MatchString(*out.Due) {
			out.Due = nil
		}
	}
	if out.Priority != nil && (*out.Priority < 1 || *out.Priority > 4) {
		out.Priority = nil
	}
	if out.Project != nil && !contains(req.Projects, *out.Project) {
		out.Project = nil
	}
	return out, usage, nil
}

// ── Focus: pick what to do now ──

type FocusTask struct {
	ID       string `json:"id"`
	Text     string `json:"text"`
	Project  string `json:"project,omitempty"`
	Due      string `json:"due,omitempty"`
	Priority int    `json:"priority,omitempty"`
	AgeDays  int    `json:"ageDays"`
	Doing    bool   `json:"doing,omitempty"`
}

type FocusRequest struct {
	Today string      `json:"today"`
	Tasks []FocusTask `json:"tasks"`
}

type FocusPick struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
}

const focusSystem = `You help someone decide what to work on right now. From "tasks", pick at most 3 open tasks to do next, best first.
Weigh: overdue and due today first, then priority (1 = most urgent), tasks already in progress ("doing"), and tasks that have waited long (ageDays).
Reply with one JSON object: {"picks": [{"id": string, "reason": string}]}
- "id" must be copied exactly from the input.
- "reason": one short sentence, in the same language as the task texts, saying why now.`

func (c *Client) Focus(ctx context.Context, req FocusRequest) ([]FocusPick, Usage, error) {
	in, _ := json.Marshal(req)
	var out struct {
		Picks []FocusPick `json:"picks"`
	}
	usage, err := c.Complete(ctx, focusSystem, string(in), 400, &out)
	if err != nil {
		return nil, usage, err
	}
	valid := map[string]bool{}
	for _, t := range req.Tasks {
		valid[t.ID] = true
	}
	picks := []FocusPick{}
	seen := map[string]bool{}
	for _, p := range out.Picks {
		if !valid[p.ID] || seen[p.ID] || len(picks) == 3 {
			continue
		}
		seen[p.ID] = true
		p.Reason = truncate(strings.TrimSpace(p.Reason), 200)
		picks = append(picks, p)
	}
	return picks, usage, nil
}

// ── Triage: suggest a project for each inbox task ──

type TriageProject struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type TriageTask struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

type TriageRequest struct {
	Tasks    []TriageTask    `json:"tasks"`
	Projects []TriageProject `json:"projects"`
}

type TriageMove struct {
	ID      string `json:"id"`
	Project string `json:"project"`
}

const triageSystem = `You sort inbox tasks into the user's existing projects.
Reply with one JSON object: {"moves": [{"id": task id, "project": project id}]}
- Only include a task when one project is a clearly good fit. Leave unclear tasks out.
- Copy ids exactly from the input. Never invent ids.`

func (c *Client) Triage(ctx context.Context, req TriageRequest) ([]TriageMove, Usage, error) {
	in, _ := json.Marshal(req)
	var out struct {
		Moves []TriageMove `json:"moves"`
	}
	usage, err := c.Complete(ctx, triageSystem, string(in), 800, &out)
	if err != nil {
		return nil, usage, err
	}
	tasks, projects := map[string]bool{}, map[string]bool{}
	for _, t := range req.Tasks {
		tasks[t.ID] = true
	}
	for _, p := range req.Projects {
		projects[p.ID] = true
	}
	moves := []TriageMove{}
	seen := map[string]bool{}
	for _, m := range out.Moves {
		if tasks[m.ID] && projects[m.Project] && !seen[m.ID] {
			seen[m.ID] = true
			moves = append(moves, m)
		}
	}
	return moves, usage, nil
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func truncate(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}
