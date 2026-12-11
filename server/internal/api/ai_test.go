package api

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/xpasqa/forestar/server/internal/ai"
	"github.com/xpasqa/forestar/server/internal/config"
)

// fakeProvider streams an OpenAI-style chat completion whose content is split
// into awkward chunks (mid-JSON, mid-line) like real token streams.
func fakeProvider(t *testing.T, status int, content string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer sk-test" {
			http.Error(w, `{"error":"bad request to fake"}`, http.StatusBadRequest)
			return
		}
		var body struct {
			Model    string `json:"model"`
			Stream   bool   `json:"stream"`
			Messages []struct{ Role, Content string }
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.Model != "gpt-4o-mini" || !body.Stream || len(body.Messages) != 2 {
			http.Error(w, "unexpected request", http.StatusBadRequest)
			return
		}
		if status != 200 {
			http.Error(w, `{"error":{"message":"nope"}}`, status)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for i := 0; i < len(content); i += 7 {
			piece := content[i:min(i+7, len(content))]
			b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]string{"content": piece}}}})
			fmt.Fprintf(w, "data: %s\n\n", b)
			w.(http.Flusher).Flush()
		}
		fmt.Fprint(w, "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":120,\"completion_tokens\":45}}\n\n")
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	t.Cleanup(srv.Close)
	return srv
}

func withAI(baseURL string, limit int) func(*config.Config, *ai.Client) {
	return func(c *config.Config, a *ai.Client) {
		c.AIDailyLimit = limit
		*a = ai.Client{BaseURL: baseURL + "/v1", APIKey: "sk-test", Model: "gpt-4o-mini", HTTP: http.DefaultClient}
	}
}

type sse struct{ event, data string }

func callAI(t *testing.T, c *client, action string) (int, []sse) {
	t.Helper()
	body := `{"action":"` + action + `","context":{"text":"Launch landing page","path":["Marketing"],"siblings":[],"children":[{"text":"Write copy","done":true}]},"variant":0}`
	req, _ := http.NewRequest("POST", c.base+"/api/v1/ai", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		io.Copy(io.Discard, res.Body)
		return res.StatusCode, nil
	}
	var out []sse
	var cur sse
	sc := bufio.NewScanner(res.Body)
	for sc.Scan() {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "event: "):
			cur.event = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: "):
			cur.data = strings.TrimPrefix(line, "data: ")
		case line == "" && cur.event != "":
			out = append(out, cur)
			cur = sse{}
		}
	}
	return 200, out
}

const modelOutput = "```json\n" +
	`{"text":"Pick a headline","todo":true,"priority":1}` + "\n" +
	`- {"text":"Design hero section","todo":true,"priority":9}` + "\n" +
	"Sure! Here are more ideas:\n" +
	`{"text":"Set up analytics","todo":true,"children":[{"text":"Install script"},{"text":""}]}` + "\n" +
	"```"

func TestAIStreamsDrafts(t *testing.T) {
	up := fakeProvider(t, 200, modelOutput)
	e := setup(t, withAI(up.URL, 5))
	c, _ := login(t, e, "ana@example.com")

	code, events := callAI(t, c, "breakdown")
	if code != 200 {
		t.Fatalf("status %d", code)
	}
	var drafts []ai.Draft
	var done map[string]int
	for _, ev := range events {
		switch ev.event {
		case "draft":
			var d ai.Draft
			if err := json.Unmarshal([]byte(ev.data), &d); err != nil {
				t.Fatal(err)
			}
			drafts = append(drafts, d)
		case "done":
			_ = json.Unmarshal([]byte(ev.data), &done)
		case "error":
			t.Fatalf("error event: %s", ev.data)
		}
	}
	if len(drafts) != 3 {
		t.Fatalf("want 3 drafts (fences and prose skipped), got %+v", drafts)
	}
	if drafts[0].Priority != 1 || drafts[1].Priority != 0 {
		t.Fatalf("priorities not cleaned: %+v", drafts)
	}
	if len(drafts[2].Children) != 1 {
		t.Fatalf("empty child not dropped: %+v", drafts[2])
	}
	if done["remaining"] != 4 {
		t.Fatalf("remaining quota: %v", done)
	}
}

func TestAIQuotaAndRefund(t *testing.T) {
	up := fakeProvider(t, 200, modelOutput)
	e := setup(t, withAI(up.URL, 1))
	c, _ := login(t, e, "ana@example.com")
	if code, _ := callAI(t, c, "guide"); code != 200 {
		t.Fatalf("first call: %d", code)
	}
	if code, _ := callAI(t, c, "guide"); code != http.StatusTooManyRequests {
		t.Fatalf("over quota: want 429, got %d", code)
	}

	// Provider failures are reported as an error event and do not use quota.
	bad := fakeProvider(t, 401, "")
	e2 := setup(t, withAI(bad.URL, 1))
	c2, _ := login(t, e2, "bob@example.com")
	for i := 0; i < 2; i++ {
		code, events := callAI(t, c2, "explore")
		if code != 200 || len(events) != 1 || events[0].event != "error" || !strings.Contains(events[0].data, "ai_misconfigured") {
			t.Fatalf("attempt %d: %d %+v", i, code, events)
		}
	}
}

func TestAINotConfigured(t *testing.T) {
	e := setup(t)
	c, _ := login(t, e, "ana@example.com")
	if code, _ := callAI(t, c, "guide"); code != http.StatusServiceUnavailable {
		t.Fatalf("want 503 when no key, got %d", code)
	}
}

func TestAIRejectsBadInput(t *testing.T) {
	up := fakeProvider(t, 200, modelOutput)
	e := setup(t, withAI(up.URL, 5))
	c, _ := login(t, e, "ana@example.com")
	if code, _ := callAI(t, c, "write-my-essay"); code != http.StatusBadRequest {
		t.Fatalf("unknown action: want 400, got %d", code)
	}
}

// fakeJSONProvider answers non-streaming chat completions with a fixed content.
func fakeJSONProvider(t *testing.T, content string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Stream         bool              `json:"stream"`
			ResponseFormat map[string]string `json:"response_format"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.Stream || body.ResponseFormat["type"] != "json_object" {
			http.Error(w, "expected a JSON-mode request", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]string{"content": content}}},
			"usage":   map[string]int{"prompt_tokens": 50, "completion_tokens": 20},
		})
	}))
	t.Cleanup(srv.Close)
	return srv
}

func postJSON(t *testing.T, c *client, path string, body any) (int, map[string]any) {
	t.Helper()
	var out map[string]any
	code := c.do("POST", path, body, &out)
	return code, out
}

func TestAIParseCleansOutput(t *testing.T) {
	// The model adds prose around the JSON and invents a project and a bad priority.
	up := fakeJSONProvider(t, `Sure! {"text":"Meeting tim jam 15:00","due":"2026-12-12","priority":1,"project":"Kerja"} hope this helps`)
	e := setup(t, withAI(up.URL, 5))
	c, _ := login(t, e, "ana@example.com")

	code, out := postJSON(t, c, "/api/v1/ai/parse", map[string]any{"text": "besok jam 3 meeting tim penting", "today": "2026-12-11", "projects": []string{"Kerja", "Rumah"}})
	if code != 200 {
		t.Fatalf("parse: %d %v", code, out)
	}
	res := out["result"].(map[string]any)
	if res["text"] != "Meeting tim jam 15:00" || res["due"] != "2026-12-12" || res["priority"].(float64) != 1 || res["project"] != "Kerja" {
		t.Fatalf("parse result: %v", res)
	}

	bad := fakeJSONProvider(t, `{"text":"x","due":"tomorrow","priority":9,"project":"Invented"}`)
	e2 := setup(t, withAI(bad.URL, 5))
	c2, _ := login(t, e2, "bob@example.com")
	_, out = postJSON(t, c2, "/api/v1/ai/parse", map[string]any{"text": "x", "today": "2026-12-11", "projects": []string{"Kerja"}})
	res = out["result"].(map[string]any)
	if res["due"] != nil || res["priority"] != nil || res["project"] != nil {
		t.Fatalf("invalid fields should be dropped: %v", res)
	}
}

func TestAIFocusAndTriageKeepOnlyKnownIDs(t *testing.T) {
	up := fakeJSONProvider(t, `{"picks":[{"id":"t2","reason":"Overdue"},{"id":"ghost","reason":"?"},{"id":"t1","reason":"P1"}],
		"moves":[{"id":"t1","project":"p1"},{"id":"t2","project":"nope"}]}`)
	e := setup(t, withAI(up.URL, 5))
	c, _ := login(t, e, "ana@example.com")

	code, out := postJSON(t, c, "/api/v1/ai/focus", map[string]any{"today": "2026-12-11", "tasks": []map[string]any{
		{"id": "t1", "text": "Bayar listrik", "priority": 1, "ageDays": 2},
		{"id": "t2", "text": "Kirim laporan", "due": "2026-12-09", "ageDays": 5},
	}})
	picks := out["result"].([]any)
	if code != 200 || len(picks) != 2 || picks[0].(map[string]any)["id"] != "t2" {
		t.Fatalf("focus: %d %v", code, out)
	}

	code, out = postJSON(t, c, "/api/v1/ai/triage", map[string]any{
		"tasks":    []map[string]string{{"id": "t1", "text": "Bayar listrik"}, {"id": "t2", "text": "Kirim laporan"}},
		"projects": []map[string]string{{"id": "p1", "name": "Rumah"}},
	})
	moves := out["result"].([]any)
	if code != 200 || len(moves) != 1 || moves[0].(map[string]any)["project"] != "p1" {
		t.Fatalf("triage: %d %v", code, out)
	}
}
