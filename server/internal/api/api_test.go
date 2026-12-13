package api

// Integration tests against a real Postgres. Run with:
//   TEST_DATABASE_URL=postgres://bulet:bulet@localhost:5433/bulet_test?sslmode=disable go test ./...

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/xpasqa/forestar-outliner/server/internal/auth"
	"github.com/xpasqa/forestar-outliner/server/internal/config"
	"github.com/xpasqa/forestar-outliner/server/internal/db"
	"github.com/xpasqa/forestar-outliner/server/internal/realtime"
	"github.com/xpasqa/forestar-outliner/server/internal/secret"
	"github.com/xpasqa/forestar-outliner/server/internal/syncsvc"

	"github.com/jackc/pgx/v5/pgxpool"
)

// 32 zero-ish bytes, base64: fine for tests, never for a real server.
const testSecretKey = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="

type env struct {
	srv *httptest.Server
}

func setup(t *testing.T, opts ...func(*config.Config)) *env {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	// Fresh schema per test.
	if _, err := pool.Exec(ctx, `DROP SCHEMA public CASCADE; CREATE SCHEMA public;`); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}

	// AIAllowPrivate: the fake AI providers in these tests listen on 127.0.0.1.
	cfg := config.Config{Env: "dev", BaseURL: "http://app.test", SessionTTL: time.Hour, AIAllowPrivate: true}
	for _, o := range opts {
		o(&cfg)
	}
	box, err := secret.New(testSecretKey)
	if err != nil {
		t.Fatal(err)
	}
	a := &auth.Service{Pool: pool, SessionTTL: cfg.SessionTTL}
	hub := realtime.NewHub()
	svc := &syncsvc.Service{Pool: pool}
	if cfg.RealtimePostgres {
		svc.Notify = true
		go hub.Listen(ctx, pool, syncsvc.NotifyChannel)
	} else {
		svc.OnCommit = hub.Publish
	}
	api := New(cfg, pool, a, svc, hub, box)
	srv := httptest.NewServer(api.Handler())
	t.Cleanup(srv.Close)
	// Give the listener a moment to LISTEN before tests push.
	time.Sleep(200 * time.Millisecond)
	return &env{srv: srv}
}

type client struct {
	t     *testing.T
	base  string
	token string
}

func (c *client) do(method, path string, body any, out any) int {
	c.t.Helper()
	var rd *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	} else {
		rd = bytes.NewReader(nil)
	}
	req, _ := http.NewRequest(method, c.base+path, rd)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("X-Forestar-Client", "native")
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		if err := json.NewDecoder(res.Body).Decode(out); err != nil {
			c.t.Fatalf("%s %s: decode: %v", method, path, err)
		}
	}
	return res.StatusCode
}

type me struct {
	User       auth.User           `json:"user"`
	Workspaces []syncsvc.Workspace `json:"workspaces"`
}

const testPassword = "correct horse battery"

// login signs up (or signs in, if the account exists) and returns a client
// holding a Bearer token, plus the user's first workspace id.
func login(t *testing.T, e *env, email string) (*client, string) {
	t.Helper()
	c := &client{t: t, base: e.srv.URL}
	var v struct {
		Token string `json:"token"`
	}
	creds := map[string]string{"email": email, "password": testPassword}
	code := c.do("POST", "/api/v1/auth/signup", creds, &v)
	if code == http.StatusConflict {
		code = c.do("POST", "/api/v1/auth/login", creds, &v)
	}
	if code != 200 && code != 201 {
		t.Fatalf("sign up / in: %d", code)
	}
	c.token = v.Token
	var m me
	if code := c.do("GET", "/api/v1/me", nil, &m); code != 200 || len(m.Workspaces) != 1 {
		t.Fatalf("me: %d %+v", code, m)
	}
	return c, m.Workspaces[0].ID.String()
}

var clock int64 = time.Now().UnixMilli() - 60_000

func ts(device string) string {
	clock++
	return fmt.Sprintf("%013d-0000-%s", clock, device)
}

func op(id, node, ts string, set map[string]any) map[string]any {
	return map[string]any{"id": id, "node": node, "ts": ts, "set": set}
}

func push(t *testing.T, c *client, ws string, ops ...map[string]any) syncsvc.PushResult {
	t.Helper()
	var res syncsvc.PushResult
	if code := c.do("POST", "/api/v1/workspaces/"+ws+"/ops", map[string]any{"ops": ops}, &res); code != 200 {
		t.Fatalf("push: %d", code)
	}
	return res
}

func pull(t *testing.T, c *client, ws string, since int64) syncsvc.Changes {
	t.Helper()
	var ch syncsvc.Changes
	if code := c.do("GET", fmt.Sprintf("/api/v1/workspaces/%s/changes?since=%d", ws, since), nil, &ch); code != 200 {
		t.Fatalf("pull: %d", code)
	}
	return ch
}

func byID(nodes []syncsvc.Node) map[string]syncsvc.Node {
	m := map[string]syncsvc.Node{}
	for _, n := range nodes {
		m[n.ID] = n
	}
	return m
}

func TestPasswordSignUpAndSignIn(t *testing.T) {
	e := setup(t)
	c := &client{t: t, base: e.srv.URL}
	if code := c.do("POST", "/api/v1/auth/signup", map[string]string{"email": "ana@example.com", "password": "short"}, nil); code != 400 {
		t.Fatalf("weak password: want 400, got %d", code)
	}
	if code := c.do("POST", "/api/v1/auth/signup", map[string]string{"email": "Ana@Example.com", "password": testPassword}, nil); code != 201 {
		t.Fatalf("sign up: %d", code)
	}
	if code := c.do("POST", "/api/v1/auth/signup", map[string]string{"email": "ana@example.com", "password": testPassword}, nil); code != 409 {
		t.Fatalf("duplicate sign up: want 409, got %d", code)
	}
	var wrong, unknown map[string]map[string]string
	if code := c.do("POST", "/api/v1/auth/login", map[string]string{"email": "ana@example.com", "password": "not the password"}, &wrong); code != 401 {
		t.Fatalf("wrong password: want 401, got %d", code)
	}
	if code := c.do("POST", "/api/v1/auth/login", map[string]string{"email": "nobody@example.com", "password": testPassword}, &unknown); code != 401 {
		t.Fatalf("unknown email: want 401, got %d", code)
	}
	if wrong["error"]["message"] != unknown["error"]["message"] {
		t.Fatal("wrong password and unknown email must look the same")
	}
	if code := c.do("POST", "/api/v1/auth/login", map[string]string{"email": "ANA@example.com", "password": testPassword}, nil); code != 200 {
		t.Fatalf("sign in (any email case): %d", code)
	}
}

func TestSignInNeedsClientHeader(t *testing.T) {
	e := setup(t)
	login(t, e, "ana@example.com")
	req, _ := http.NewRequest("POST", e.srv.URL+"/api/v1/auth/login", strings.NewReader(`{"email":"ana@example.com","password":"`+testPassword+`"}`))
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("sign-in without the app header (login CSRF): want 403, got %d", res.StatusCode)
	}
}

func TestChangePasswordSignsOutOtherSessions(t *testing.T) {
	e := setup(t)
	phone, _ := login(t, e, "ana@example.com")
	laptop, _ := login(t, e, "ana@example.com")
	if code := laptop.do("POST", "/api/v1/auth/password", map[string]string{"current": "nope nope nope", "new": "a brand new secret"}, nil); code != 401 {
		t.Fatalf("wrong current password: want 401, got %d", code)
	}
	if code := laptop.do("POST", "/api/v1/auth/password", map[string]string{"current": testPassword, "new": "a brand new secret"}, nil); code != 204 {
		t.Fatalf("change password: %d", code)
	}
	if code := laptop.do("GET", "/api/v1/me", nil, nil); code != 200 {
		t.Fatalf("the session that changed it stays signed in: %d", code)
	}
	if code := phone.do("GET", "/api/v1/me", nil, nil); code != 401 {
		t.Fatalf("other sessions are signed out: %d", code)
	}
	c := &client{t: t, base: e.srv.URL}
	if code := c.do("POST", "/api/v1/auth/login", map[string]string{"email": "ana@example.com", "password": testPassword}, nil); code != 401 {
		t.Fatalf("old password must stop working: %d", code)
	}
	if code := c.do("POST", "/api/v1/auth/login", map[string]string{"email": "ana@example.com", "password": "a brand new secret"}, nil); code != 200 {
		t.Fatalf("new password: %d", code)
	}
}

func TestSecondLoginReusesAccount(t *testing.T) {
	e := setup(t)
	_, ws1 := login(t, e, "ana@example.com")
	_, ws2 := login(t, e, "ANA@example.com")
	if ws1 != ws2 {
		t.Fatalf("second login created a new account/workspace: %s vs %s", ws1, ws2)
	}
}

func TestCookieWritesNeedClientHeader(t *testing.T) {
	e := setup(t)
	c, ws := login(t, e, "ana@example.com")
	req, _ := http.NewRequest("POST", e.srv.URL+"/api/v1/workspaces/"+ws+"/ops", strings.NewReader(`{"ops":[]}`))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: c.token})
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("cookie write without header: want 403, got %d", res.StatusCode)
	}
}

func TestPushPullAndConflicts(t *testing.T) {
	e := setup(t)
	c, ws := login(t, e, "ana@example.com")

	res := push(t, c, ws,
		op("o1", "proj", ts("A"), map[string]any{"text": "Project", "position": map[string]string{"parent": "root", "sort": "a0"}}),
		op("o2", "task", ts("A"), map[string]any{"text": "Task", "todo": true, "priority": 1, "due": "2026-12-24", "position": map[string]string{"parent": "proj", "sort": "a0"}}),
	)
	if len(res.Applied) != 2 || len(res.Rejected) != 0 || res.Rev != 2 {
		t.Fatalf("create: %+v", res)
	}
	nodes := byID(pull(t, c, ws, 0).Nodes)
	if nodes["task"].Parent != "proj" || nodes["task"].Priority == nil || *nodes["task"].Priority != 1 || *nodes["task"].Due != "2026-12-24" {
		t.Fatalf("pulled task wrong: %+v", nodes["task"])
	}

	// Two devices edit different fields of the same node: both survive.
	older, newer := ts("A"), ts("B")
	push(t, c, ws, op("o3", "task", newer, map[string]any{"done": true}))
	push(t, c, ws, op("o4", "task", older, map[string]any{"text": "Task (renamed offline)"}))
	// Same field, older clock arrives late: ignored.
	push(t, c, ws, op("o5", "task", older, map[string]any{"done": false}))

	got := byID(pull(t, c, ws, 0).Nodes)["task"]
	if !got.Done || got.Text != "Task (renamed offline)" {
		t.Fatalf("LWW per field broken: %+v", got)
	}

	// Retried push is a no-op.
	dup := push(t, c, ws, op("o3", "task", ts("B"), map[string]any{"done": false}))
	if len(dup.Duplicate) != 1 || !byID(pull(t, c, ws, 0).Nodes)["task"].Done {
		t.Fatalf("duplicate op was applied again: %+v", dup)
	}
}

// Logbook fields round-trip, and a bad completion date is refused.
func TestLogbookFields(t *testing.T) {
	e := setup(t)
	c, ws := login(t, e, "ana@example.com")
	push(t, c, ws, op("o1", "t", ts("A"), map[string]any{"text": "Done thing", "todo": true, "position": map[string]string{"parent": "root", "sort": "a0"}}))
	res := push(t, c, ws,
		op("o2", "t", ts("B"), map[string]any{"done": true, "doneOn": "2026-12-11", "logged": true}),
		op("o3", "t", ts("C"), map[string]any{"doneOn": "11/12/2026"}),
	)
	if len(res.Rejected) != 1 || res.Rejected[0].Field != "doneOn" {
		t.Fatalf("want only the bad doneOn rejected: %+v", res)
	}
	got := byID(pull(t, c, ws, 0).Nodes)["t"]
	if !got.Done || !got.Logged || got.DoneOn == nil || *got.DoneOn != "2026-12-11" {
		t.Fatalf("logbook fields not stored: %+v", got)
	}
	// A trunk colour is a palette name or null.
	res = push(t, c, ws, op("o5", "t", ts("C2"), map[string]any{"color": "teal"}), op("o6", "t", ts("C3"), map[string]any{"color": "#ff0000"}))
	if len(res.Rejected) != 1 || res.Rejected[0].Field != "color" {
		t.Fatalf("want only the hex colour rejected: %+v", res)
	}
	if got := byID(pull(t, c, ws, 0).Nodes)["t"]; got.Color == nil || *got.Color != "teal" {
		t.Fatalf("colour not stored: %+v", got)
	}
	// Unlogging clears both.
	push(t, c, ws, op("o4", "t", ts("D"), map[string]any{"done": false, "doneOn": nil, "logged": false}))
	got = byID(pull(t, c, ws, 0).Nodes)["t"]
	if got.Done || got.Logged || got.DoneOn != nil {
		t.Fatalf("unlog not stored: %+v", got)
	}
}

func TestCycleAndBadValuesRejected(t *testing.T) {
	e := setup(t)
	c, ws := login(t, e, "ana@example.com")
	push(t, c, ws,
		op("o1", "a", ts("A"), map[string]any{"position": map[string]string{"parent": "root", "sort": "a0"}}),
		op("o2", "b", ts("A"), map[string]any{"position": map[string]string{"parent": "a", "sort": "a0"}}),
	)
	res := push(t, c, ws,
		op("o3", "a", ts("A"), map[string]any{"position": map[string]string{"parent": "b", "sort": "a0"}}),
		op("o4", "b", ts("A"), map[string]any{"priority": 9, "text": "ok"}),
		op("o5", "c", ts("A"), map[string]any{"position": map[string]string{"parent": "missing", "sort": "a0"}}),
	)
	if len(res.Rejected) != 3 {
		t.Fatalf("want 3 rejections (cycle, priority, missing parent), got %+v", res.Rejected)
	}
	nodes := byID(pull(t, c, ws, 0).Nodes)
	if nodes["a"].Parent != "root" || nodes["b"].Text != "ok" || nodes["b"].Priority != nil {
		t.Fatalf("state after rejections: %+v", nodes)
	}
}

func TestDeletesSyncAsTombstones(t *testing.T) {
	e := setup(t)
	c, ws := login(t, e, "ana@example.com")
	r1 := push(t, c, ws, op("o1", "x", ts("A"), map[string]any{"text": "bye"}))
	push(t, c, ws, op("o2", "x", ts("A"), map[string]any{"deleted": true}))

	if n := len(pull(t, c, ws, 0).Nodes); n != 0 {
		t.Fatalf("first sync should skip tombstones, got %d nodes", n)
	}
	ch := pull(t, c, ws, r1.Rev)
	if len(ch.Nodes) != 1 || !ch.Nodes[0].Deleted {
		t.Fatalf("incremental sync should deliver the tombstone: %+v", ch)
	}
}

func TestPullPagination(t *testing.T) {
	e := setup(t)
	c, ws := login(t, e, "ana@example.com")
	var ops []map[string]any
	for i := 0; i < 25; i++ {
		ops = append(ops, op(fmt.Sprintf("o%d", i), fmt.Sprintf("n%d", i), ts("A"), map[string]any{"text": "x"}))
	}
	push(t, c, ws, ops...)
	seen := map[string]bool{}
	var since int64
	for pages := 0; ; pages++ {
		var ch syncsvc.Changes
		c.do("GET", fmt.Sprintf("/api/v1/workspaces/%s/changes?since=%d&limit=10", ws, since), nil, &ch)
		for _, n := range ch.Nodes {
			seen[n.ID] = true
		}
		since = ch.Rev
		if !ch.More {
			break
		}
		if pages > 5 {
			t.Fatal("pagination did not terminate")
		}
	}
	if len(seen) != 25 || since != 25 {
		t.Fatalf("paged %d nodes, cursor %d", len(seen), since)
	}
}

func TestOtherUsersCannotSeeWorkspace(t *testing.T) {
	e := setup(t)
	_, ws := login(t, e, "ana@example.com")
	bob, _ := login(t, e, "bob@example.com")
	if code := bob.do("GET", "/api/v1/workspaces/"+ws+"/changes", nil, nil); code != 404 {
		t.Fatalf("bob pulled ana's workspace: %d", code)
	}
	if code := bob.do("POST", "/api/v1/workspaces/"+ws+"/ops", map[string]any{"ops": []any{op("o1", "x", ts("B"), map[string]any{"text": "hi"})}}, nil); code != 404 {
		t.Fatalf("bob pushed to ana's workspace: %d", code)
	}
}

func TestFutureClockRejected(t *testing.T) {
	e := setup(t)
	c, ws := login(t, e, "ana@example.com")
	future := fmt.Sprintf("%013d-0000-A", time.Now().Add(time.Hour).UnixMilli())
	code := c.do("POST", "/api/v1/workspaces/"+ws+"/ops", map[string]any{"ops": []any{op("o1", "x", future, map[string]any{"text": "hi"})}}, nil)
	if code != 400 {
		t.Fatalf("future ts should be refused, got %d", code)
	}
}

func TestEventsStreamRevs(t *testing.T) { eventsStreamRevs(t, setup(t)) }

// Same, with live updates fanned out through Postgres LISTEN/NOTIFY (several instances).
func TestEventsStreamRevsViaPostgres(t *testing.T) {
	eventsStreamRevs(t, setup(t, func(c *config.Config) { c.RealtimePostgres = true }))
}

func eventsStreamRevs(t *testing.T, e *env) {
	c, ws := login(t, e, "ana@example.com")

	req, _ := http.NewRequest("GET", e.srv.URL+"/api/v1/workspaces/"+ws+"/events", nil)
	req.Header.Set("Authorization", "Bearer "+c.token)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	res, err := http.DefaultClient.Do(req.WithContext(ctx))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content type %q", ct)
	}

	revs := make(chan string, 10)
	go func() {
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			if line := sc.Text(); strings.HasPrefix(line, "data: ") {
				revs <- strings.TrimPrefix(line, "data: ")
			}
		}
	}()
	if first := <-revs; first != `{"rev":0}` {
		t.Fatalf("initial event %s", first)
	}
	push(t, c, ws, op("o1", "x", ts("A"), map[string]any{"text": "hi"}))
	select {
	case got := <-revs:
		if got != `{"rev":1}` {
			t.Fatalf("event after push: %s", got)
		}
	case <-ctx.Done():
		t.Fatal("no event after push")
	}
}
