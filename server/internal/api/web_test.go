package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWebHandlerServesSiteAndAppShell(t *testing.T) {
	dir := t.TempDir()
	write := func(p, body string) {
		full := filepath.Join(dir, p)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "HOME")
	write("app/index.html", "APP")
	write("assets/app-123.js", "JS")
	write("sw.js", "SW")
	h := webHandler(dir)

	cases := []struct {
		path, body, cache string
		code              int
	}{
		{"/", "HOME", "no-cache", 200},
		{"/app/", "APP", "no-cache", 200},
		{"/app/some/deep/link", "APP", "no-cache", 200},
		{"/assets/app-123.js", "JS", "immutable", 200},
		{"/sw.js", "SW", "no-cache", 200},
		{"/nope", "", "", 404},
		{"/../../etc/passwd", "", "", 404},
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", c.path, nil))
		if rec.Code != c.code {
			t.Fatalf("%s: status %d, want %d", c.path, rec.Code, c.code)
		}
		if c.code == 200 && (!strings.Contains(rec.Body.String(), c.body) || !strings.Contains(rec.Header().Get("Cache-Control"), c.cache)) {
			t.Fatalf("%s: body %q cache %q", c.path, rec.Body.String(), rec.Header().Get("Cache-Control"))
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("POST", "/", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST: %d", rec.Code)
	}
}
