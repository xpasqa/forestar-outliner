package api

import (
	"context"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/xpasqa/forestar/server/internal/config"
)

func TestAIKeyIsNeverReturnedAndStoredEncrypted(t *testing.T) {
	up := fakeJSONProvider(t, `{"ok":true}`)
	e := setup(t)
	c, _ := login(t, e, "ana@example.com")

	var view map[string]any
	if code := c.do("GET", "/api/v1/ai/settings", nil, &view); code != 200 || view["configured"] != false || view["baseUrl"] != "https://ai.sumopod.com/v1" {
		t.Fatalf("defaults: %d %v", code, view)
	}

	secretKey := "sk-supersecret-1234567890-a1b2"
	body := map[string]string{"baseUrl": up.URL + "/v1/", "model": "deepseek-v4.1-flash-1017", "apiKey": secretKey}
	if code := c.do("PUT", "/api/v1/ai/settings", body, &view); code != 200 {
		t.Fatalf("save: %d", code)
	}
	if view["keyHint"] != "sk-…a1b2" || view["baseUrl"] != up.URL+"/v1" || view["model"] != "deepseek-v4.1-flash-1017" {
		t.Fatalf("saved view: %v", view)
	}
	c.do("GET", "/api/v1/ai/settings", nil, &view)
	for k, v := range view {
		if s, ok := v.(string); ok && strings.Contains(s, "supersecret") {
			t.Fatalf("settings leaked the key in %q", k)
		}
	}

	// The database holds only ciphertext.
	pool, err := pgxpool.New(context.Background(), os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var raw []byte
	if err := pool.QueryRow(context.Background(), `SELECT key_ciphertext FROM user_ai_settings`).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "supersecret") {
		t.Fatal("key stored in plaintext")
	}

	// Updating the model without a key keeps the saved key working.
	if code := c.do("PUT", "/api/v1/ai/settings", map[string]string{"baseUrl": up.URL + "/v1", "model": "gpt-4o"}, &view); code != 200 || view["keyHint"] != "sk-…a1b2" {
		t.Fatalf("update without key: %d %v", code, view)
	}

	// Remove: AI falls back to "not configured".
	c.do("DELETE", "/api/v1/ai/settings", nil, nil)
	if code, _ := callAI(t, c, "guide"); code != http.StatusServiceUnavailable {
		t.Fatalf("after delete: want 503, got %d", code)
	}
}

func TestAIKeyTest(t *testing.T) {
	good := fakeJSONProvider(t, `{"ok":true}`)
	bad := fakeProvider(t, 401, "")
	e := setup(t)
	c, _ := login(t, e, "ana@example.com")

	var out map[string]any
	c.do("POST", "/api/v1/ai/settings/test", map[string]string{"baseUrl": good.URL + "/v1", "apiKey": "sk-test-key"}, &out)
	if out["ok"] != true {
		t.Fatalf("good key: %v", out)
	}
	c.do("POST", "/api/v1/ai/settings/test", map[string]string{"baseUrl": bad.URL + "/v1", "apiKey": "sk-wrong-key"}, &out)
	if out["ok"] != false || out["message"] == "" {
		t.Fatalf("bad key: %v", out)
	}
	if code := c.do("POST", "/api/v1/ai/settings/test", map[string]string{"baseUrl": good.URL + "/v1"}, nil); code != 400 {
		t.Fatalf("no key and none saved: want 400, got %d", code)
	}
}

func TestAIProviderURLCannotReachPrivateNetwork(t *testing.T) {
	up := fakeJSONProvider(t, `{"ok":true}`) // listens on 127.0.0.1
	e := setup(t, func(c *config.Config) { c.AIAllowPrivate = false })
	c, _ := login(t, e, "ana@example.com")

	// http:// is refused outright on a locked-down server.
	if code := c.do("PUT", "/api/v1/ai/settings", map[string]string{"baseUrl": up.URL + "/v1", "apiKey": "sk-test-key"}, nil); code != 400 {
		t.Fatalf("http URL: want 400, got %d", code)
	}
	// https to a private address passes validation but the connection is refused.
	var out map[string]any
	c.do("POST", "/api/v1/ai/settings/test", map[string]string{"baseUrl": "https://127.0.0.1:9/v1", "apiKey": "sk-test-key"}, &out)
	if out["ok"] != false {
		t.Fatalf("private address must not be reachable: %v", out)
	}
}
