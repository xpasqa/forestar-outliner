package api

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

// chatProvider streams `reply` and remembers the messages it was sent.
func chatProvider(t *testing.T, reply string) (*httptest.Server, func() []map[string]string) {
	t.Helper()
	var mu sync.Mutex
	var last []map[string]string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages []map[string]string `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		last = body.Messages
		mu.Unlock()
		w.Header().Set("Content-Type", "text/event-stream")
		for i := 0; i < len(reply); i += 5 {
			b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]string{"content": reply[i:min(i+5, len(reply))]}}}})
			fmt.Fprintf(w, "data: %s\n\n", b)
			w.(http.Flusher).Flush()
		}
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	t.Cleanup(srv.Close)
	return srv, func() []map[string]string { mu.Lock(); defer mu.Unlock(); return last }
}

func postSSE(t *testing.T, c *client, path, body string) (int, []sse) {
	t.Helper()
	req, _ := http.NewRequest("POST", c.base+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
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

func TestAIChatStreamsTheCoachTurn(t *testing.T) {
	reply := "Berapa berat badanmu sekarang, dan targetnya berapa?"
	up, sent := chatProvider(t, reply)
	e := setup(t)
	c, _ := login(t, e, "ana@example.com")
	saveKey(t, c, up.URL)

	body := `{"context":{"text":"Turunin berat badan","path":["Personal"],"siblings":[],"children":[]},
		"messages":[{"role":"user","content":"Mulai"},{"role":"assistant","content":"Oke"},{"role":"user","content":"85 kg"}]}`
	code, events := postSSE(t, c, "/api/v1/ai/chat", body)
	if code != 200 {
		t.Fatalf("status %d", code)
	}
	var got strings.Builder
	done := false
	for _, ev := range events {
		switch ev.event {
		case "delta":
			var d struct{ Text string }
			_ = json.Unmarshal([]byte(ev.data), &d)
			got.WriteString(d.Text)
		case "done":
			done = true
		case "error":
			t.Fatalf("error: %s", ev.data)
		}
	}
	if got.String() != reply || !done {
		t.Fatalf("reply %q done=%v", got.String(), done)
	}
	msgs := sent()
	if len(msgs) != 4 || msgs[0]["role"] != "system" || !strings.Contains(msgs[0]["content"], "Turunin berat badan") || msgs[3]["content"] != "85 kg" {
		t.Fatalf("provider got wrong messages: %+v", msgs)
	}

	// Bad roles and oversized chats are refused before reaching the provider.
	if code, _ := postSSE(t, c, "/api/v1/ai/chat", `{"context":{"text":"x","path":[],"siblings":[],"children":[]},"messages":[{"role":"system","content":"hi"}]}`); code != 400 {
		t.Fatalf("system role accepted: %d", code)
	}
	long := strings.Repeat("a", maxChatMessage+1)
	if code, _ := postSSE(t, c, "/api/v1/ai/chat", `{"context":{"text":"x","path":[],"siblings":[],"children":[]},"messages":[{"role":"user","content":"`+long+`"}]}`); code != 400 {
		t.Fatalf("huge message accepted: %d", code)
	}
}

func TestAIGuideWithConversationSendsIt(t *testing.T) {
	up, sent := chatProvider(t, `{"text":"Minggu 1","children":[{"text":"Jalan 30 menit","todo":true,"priority":1}]}`+"\n")
	e := setup(t)
	c, _ := login(t, e, "ana@example.com")
	saveKey(t, c, up.URL)

	body := `{"action":"guide","variant":0,"context":{"text":"Turunin berat badan","path":[],"siblings":[],"children":[]},
		"conversation":[{"role":"assistant","content":"Berapa kilo sekarang?"},{"role":"user","content":"85 kg, target 75"}]}`
	code, events := postSSE(t, c, "/api/v1/ai", body)
	if code != 200 || len(events) < 2 || events[0].event != "draft" {
		t.Fatalf("status %d events %+v", code, events)
	}
	prompt := sent()[1]["content"]
	if !strings.Contains(prompt, "85 kg, target 75") || !strings.Contains(prompt, "agreed on") {
		t.Fatalf("conversation not in the plan prompt: %s", prompt)
	}
	// A conversation only goes with guide.
	bad := strings.Replace(body, `"guide"`, `"breakdown"`, 1)
	if code, _ := postSSE(t, c, "/api/v1/ai", bad); code != 400 {
		t.Fatalf("conversation with breakdown accepted: %d", code)
	}
}

func TestAIHomeSeesTasksAndStreams(t *testing.T) {
	reply := "Kerjakan dulu laporan.\nACTION: {\"type\":\"add_todos\",\"trunk\":\"Kampus\",\"items\":[{\"text\":\"Kirim laporan\",\"due\":\"2026-12-14\"}]}"
	up, sent := chatProvider(t, reply)
	e := setup(t)
	c, _ := login(t, e, "ana@example.com")
	saveKey(t, c, up.URL)

	body := `{"today":"2026-12-13","name":"Ana","trunks":["Kampus","Personal"],
		"tasks":[{"text":"Laporan akhir","trunk":"Kampus","due":"2026-12-14","priority":1}],
		"messages":[{"role":"user","content":"Apa dulu yang harus aku kerjakan?"}]}`
	code, events := postSSE(t, c, "/api/v1/ai/home", body)
	if code != 200 {
		t.Fatalf("status %d", code)
	}
	var got strings.Builder
	for _, ev := range events {
		if ev.event == "delta" {
			var d struct{ Text string }
			_ = json.Unmarshal([]byte(ev.data), &d)
			got.WriteString(d.Text)
		}
		if ev.event == "error" {
			t.Fatalf("error: %s", ev.data)
		}
	}
	if got.String() != reply {
		t.Fatalf("reply %q", got.String())
	}
	sys := sent()[0]["content"]
	if !strings.Contains(sys, "Laporan akhir") || !strings.Contains(sys, "2026-12-13") || !strings.Contains(sys, "ACTION:") {
		t.Fatalf("system prompt lacks tasks/today/action format: %s", sys)
	}

	for _, bad := range []string{
		`{"today":"13/12/2026","trunks":[],"tasks":[],"messages":[{"role":"user","content":"hi"}]}`,
		`{"today":"2026-12-13","trunks":[],"tasks":[],"messages":[]}`,
	} {
		if code, _ := postSSE(t, c, "/api/v1/ai/home", bad); code != 400 {
			t.Fatalf("bad home request accepted (%d): %s", code, bad)
		}
	}
}
