// Package api is the HTTP layer: routing, auth, and JSON handlers.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/xpasqa/forestar-outliner/server/internal/ai"
	"github.com/xpasqa/forestar-outliner/server/internal/auth"
	"github.com/xpasqa/forestar-outliner/server/internal/config"
	"github.com/xpasqa/forestar-outliner/server/internal/realtime"
	"github.com/xpasqa/forestar-outliner/server/internal/secret"
	"github.com/xpasqa/forestar-outliner/server/internal/syncsvc"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	sessionCookie = "forestar_session"
	clientHeader  = "X-Forestar-Client"
	maxJSONBody   = 1 << 20  // 1 MiB
	maxOpsBody    = 16 << 20 // 16 MiB: 500 ops with long text
)

type API struct {
	cfg     config.Config
	pool    *pgxpool.Pool
	auth    *auth.Service
	sync    *syncsvc.Service
	hub     *realtime.Hub
	secrets *secret.Box  // nil when FORESTAR_SECRET_KEY is unset (no BYOK)
	aiHTTP  *http.Client // refuses private addresses (users pick the URL)

	loginIP    *limiter
	loginEmail *limiter
	pushUser   *limiter
	aiUser     *limiter
}

func New(cfg config.Config, pool *pgxpool.Pool, a *auth.Service, s *syncsvc.Service, hub *realtime.Hub, secrets *secret.Box) *API {
	return &API{
		cfg: cfg, pool: pool, auth: a, sync: s, hub: hub, secrets: secrets, aiHTTP: ai.SafeHTTPClient(cfg.AIAllowPrivate),
		loginIP:    newLimiter(6*time.Second, 10), // ~10/min per IP
		loginEmail: newLimiter(30*time.Second, 5), // bursts of 5, then 2/min per address
		pushUser:   newLimiter(50*time.Millisecond, 100),
		aiUser:     newLimiter(3*time.Second, 10), // bursts of 10, then one every 3 s
	}
}

// Sweep drops idle rate-limit buckets. Call periodically.
func (a *API) Sweep() {
	for _, l := range []*limiter{a.loginIP, a.loginEmail, a.pushUser, a.aiUser} {
		l.sweep(time.Hour)
	}
}

func (a *API) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, 200, map[string]string{"status": "ok"}) })
	mux.HandleFunc("GET /readyz", a.ready)

	mux.HandleFunc("POST /api/v1/auth/signup", a.signUp)
	mux.HandleFunc("POST /api/v1/auth/login", a.signIn)
	mux.Handle("POST /api/v1/auth/password", a.authed(a.changePassword))
	mux.HandleFunc("POST /api/v1/auth/logout", a.logout)

	mux.Handle("GET /api/v1/me", a.authed(a.me))
	mux.Handle("POST /api/v1/workspaces", a.authed(a.createWorkspace))
	mux.Handle("POST /api/v1/workspaces/{ws}/ops", a.authed(a.push))
	mux.Handle("GET /api/v1/workspaces/{ws}/changes", a.authed(a.pull))
	mux.Handle("GET /api/v1/workspaces/{ws}/events", a.authed(a.events))
	mux.Handle("POST /api/v1/ai", a.authed(a.aiSuggest))
	mux.Handle("POST /api/v1/ai/chat", a.authed(a.aiChat))
	mux.Handle("POST /api/v1/ai/home", a.authed(a.aiHome))
	mux.Handle("POST /api/v1/ai/parse", a.authed(a.aiParse))
	mux.Handle("POST /api/v1/ai/focus", a.authed(a.aiFocus))
	mux.Handle("POST /api/v1/ai/triage", a.authed(a.aiTriage))
	mux.Handle("GET /api/v1/ai/settings", a.authed(a.getAISettings))
	mux.Handle("PUT /api/v1/ai/settings", a.authed(a.putAISettings))
	mux.Handle("DELETE /api/v1/ai/settings", a.authed(a.deleteAISettings))
	mux.Handle("POST /api/v1/ai/settings/test", a.authed(a.testAISettings))
	mux.Handle("GET /api/v1/vault", a.authed(a.getVault))
	mux.Handle("POST /api/v1/vault/unlock", a.authed(a.unlockVault))
	mux.Handle("PUT /api/v1/vault/pin", a.authed(a.setVaultPin))

	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "No such endpoint")
	})
	if a.cfg.WebDir != "" {
		mux.Handle("/", webHandler(a.cfg.WebDir))
	}
	return a.observe(a.secure(mux))
}

// ── helpers ──

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]apiError{"error": {Code: code, Message: msg}})
}

func (a *API) internal(w http.ResponseWriter, r *http.Request, err error) {
	slog.Error("handler error", "request_id", r.Context().Value(keyRequestID), "path", r.URL.Path, "err", err)
	writeError(w, http.StatusInternalServerError, "internal", "Something went wrong")
}

func decode(w http.ResponseWriter, r *http.Request, limit int64, v any) bool {
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		writeError(w, http.StatusUnsupportedMediaType, "bad_content_type", "Send application/json")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_large", "Request body too large")
		} else {
			writeError(w, http.StatusBadRequest, "bad_json", "Invalid JSON: "+err.Error())
		}
		return false
	}
	return true
}

func userFrom(r *http.Request) auth.User {
	u, _ := r.Context().Value(keyUser).(auth.User)
	return u
}

// sessionToken reads a Bearer token first, then the cookie. via reports which.
func sessionToken(r *http.Request) (token, via string) {
	if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
		return strings.TrimSpace(h[len("Bearer "):]), "bearer"
	}
	if c, err := r.Cookie(sessionCookie); err == nil {
		return c.Value, "cookie"
	}
	return "", ""
}

// authed requires a valid session. Cookie-authenticated writes must also carry
// the X-Forestar-Client header, which cross-site forms cannot send (CSRF guard).
func (a *API) authed(h http.HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, via := sessionToken(r)
		if token == "" {
			writeError(w, http.StatusUnauthorized, "unauthenticated", "Sign in first")
			return
		}
		if via == "cookie" && r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get(clientHeader) == "" {
			writeError(w, http.StatusForbidden, "csrf", "Missing "+clientHeader+" header")
			return
		}
		u, err := a.auth.Authenticate(r.Context(), token)
		if errors.Is(err, auth.ErrNoSession) {
			writeError(w, http.StatusUnauthorized, "unauthenticated", "Session expired, sign in again")
			return
		}
		if err != nil {
			a.internal(w, r, err)
			return
		}
		ctx := context.WithValue(r.Context(), keyUser, u)
		ctx = context.WithValue(ctx, keyAuthVia, via)
		h(w, r.WithContext(ctx))
	})
}

// workspace parses {ws} and checks membership. write=true also requires a role
// that may edit.
func (a *API) workspace(w http.ResponseWriter, r *http.Request, write bool) (uuid.UUID, bool) {
	ws, err := uuid.Parse(r.PathValue("ws"))
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found", "Workspace not found")
		return ws, false
	}
	role, err := a.sync.Role(r.Context(), ws, userFrom(r).ID)
	if errors.Is(err, syncsvc.ErrNotMember) {
		// 404, not 403: do not confirm that someone else's workspace exists.
		writeError(w, http.StatusNotFound, "not_found", "Workspace not found")
		return ws, false
	}
	if err != nil {
		a.internal(w, r, err)
		return ws, false
	}
	if write && role == "viewer" {
		writeError(w, http.StatusForbidden, "read_only", "You can view this workspace but not edit it")
		return ws, false
	}
	return ws, true
}

// ── handlers ──

func (a *API) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := a.pool.Ping(ctx); err != nil {
		writeError(w, http.StatusServiceUnavailable, "db_unavailable", "Database not reachable")
		return
	}
	writeJSON(w, 200, map[string]any{"status": "ready", "subscribers": a.hub.Subscribers()})
}

type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// readCredentials applies rate limits and validates the email. The custom
// header requirement stops other sites from signing a visitor into an account
// of theirs (login CSRF).
func (a *API) readCredentials(w http.ResponseWriter, r *http.Request) (string, string, bool) {
	if r.Header.Get(clientHeader) == "" {
		writeError(w, http.StatusForbidden, "csrf", "Missing "+clientHeader+" header")
		return "", "", false
	}
	if !a.loginIP.allow(a.clientIP(r)) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many attempts, try again in a minute")
		return "", "", false
	}
	var body credentials
	if !decode(w, r, maxJSONBody, &body) {
		return "", "", false
	}
	email, err := auth.NormalizeEmail(body.Email)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_email", "Enter a valid email address")
		return "", "", false
	}
	if !a.loginEmail.allow(email) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many attempts for this email, try again in a few minutes")
		return "", "", false
	}
	return email, body.Password, true
}

func (a *API) signUp(w http.ResponseWriter, r *http.Request) {
	email, password, ok := a.readCredentials(w, r)
	if !ok {
		return
	}
	u, session, err := a.auth.SignUp(r.Context(), email, password, r.UserAgent())
	switch {
	case errors.Is(err, auth.ErrWeakPassword):
		writeError(w, http.StatusBadRequest, "weak_password", "Use a password of at least 8 characters")
	case errors.Is(err, auth.ErrEmailTaken):
		writeError(w, http.StatusConflict, "email_taken", "An account with this email already exists. Sign in instead.")
	case err != nil:
		a.internal(w, r, err)
	default:
		a.startSession(w, r, u, session, http.StatusCreated)
	}
}

func (a *API) signIn(w http.ResponseWriter, r *http.Request) {
	email, password, ok := a.readCredentials(w, r)
	if !ok {
		return
	}
	u, session, err := a.auth.SignIn(r.Context(), email, password, r.UserAgent())
	switch {
	case errors.Is(err, auth.ErrWrongCredentials):
		writeError(w, http.StatusUnauthorized, "wrong_credentials", "Wrong email or password")
	case err != nil:
		a.internal(w, r, err)
	default:
		a.startSession(w, r, u, session, http.StatusOK)
	}
}

func (a *API) startSession(w http.ResponseWriter, r *http.Request, u auth.User, session string, status int) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: session, Path: "/",
		HttpOnly: true, Secure: !a.cfg.Dev(), SameSite: http.SameSiteLaxMode,
		MaxAge: int(a.cfg.SessionTTL.Seconds()),
	})
	resp := map[string]any{"user": u}
	// Native clients (Electron, scripts) get the token to send as a Bearer header.
	// Browsers never see it: the HttpOnly cookie keeps it away from page scripts.
	if r.Header.Get(clientHeader) == "native" {
		resp["token"] = session
	}
	writeJSON(w, status, resp)
}

func (a *API) changePassword(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Current string `json:"current"`
		New     string `json:"new"`
	}
	if !decode(w, r, maxJSONBody, &body) {
		return
	}
	token, _ := sessionToken(r)
	err := a.auth.ChangePassword(r.Context(), userFrom(r).ID, body.Current, body.New, token)
	switch {
	case errors.Is(err, auth.ErrWeakPassword):
		writeError(w, http.StatusBadRequest, "weak_password", "Use a password of at least 8 characters")
	case errors.Is(err, auth.ErrWrongCredentials):
		writeError(w, http.StatusUnauthorized, "wrong_password", "Your current password is not right")
	case err != nil:
		a.internal(w, r, err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *API) logout(w http.ResponseWriter, r *http.Request) {
	token, via := sessionToken(r)
	if via == "cookie" && r.Header.Get(clientHeader) == "" {
		writeError(w, http.StatusForbidden, "csrf", "Missing "+clientHeader+" header")
		return
	}
	if token != "" {
		if err := a.auth.Logout(r.Context(), token); err != nil {
			a.internal(w, r, err)
			return
		}
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: !a.cfg.Dev(), SameSite: http.SameSiteLaxMode})
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) me(w http.ResponseWriter, r *http.Request) {
	u := userFrom(r)
	wss, err := a.sync.Workspaces(r.Context(), u.ID)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, 200, map[string]any{"user": u, "workspaces": wss})
}

func (a *API) createWorkspace(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if !decode(w, r, maxJSONBody, &body) {
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || len(name) > 100 {
		writeError(w, http.StatusBadRequest, "invalid_name", "Name must be 1-100 characters")
		return
	}
	var id uuid.UUID
	err := pgx.BeginFunc(r.Context(), a.pool, func(tx pgx.Tx) error {
		var err error
		id, err = auth.CreateWorkspace(r.Context(), tx, userFrom(r).ID, name)
		return err
	})
	if err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, syncsvc.Workspace{ID: id, Name: name, Role: "owner"})
}

func (a *API) push(w http.ResponseWriter, r *http.Request) {
	ws, ok := a.workspace(w, r, true)
	if !ok {
		return
	}
	if !a.pushUser.allow(userFrom(r).ID.String()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many writes, slow down")
		return
	}
	var body struct {
		Ops []syncsvc.Op `json:"ops"`
	}
	if !decode(w, r, maxOpsBody, &body) {
		return
	}
	if err := syncsvc.ValidateOps(body.Ops, time.Now()); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_ops", err.Error())
		return
	}
	res, err := a.sync.Push(r.Context(), ws, body.Ops)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, 200, res)
}

func (a *API) pull(w http.ResponseWriter, r *http.Request) {
	ws, ok := a.workspace(w, r, false)
	if !ok {
		return
	}
	q := r.URL.Query()
	since, err := strconv.ParseInt(q.Get("since"), 10, 64)
	if q.Get("since") == "" {
		since, err = 0, nil
	}
	if err != nil || since < 0 {
		writeError(w, http.StatusBadRequest, "invalid_since", "since must be a non-negative integer")
		return
	}
	limit := 1000
	if l := q.Get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil || n < 1 || n > 5000 {
			writeError(w, http.StatusBadRequest, "invalid_limit", "limit must be 1-5000")
			return
		}
		limit = n
	}
	ch, err := a.sync.Pull(r.Context(), ws, since, limit)
	if err != nil {
		a.internal(w, r, err)
		return
	}
	writeJSON(w, 200, ch)
}

// events streams the workspace's latest rev as Server-Sent Events.
func (a *API) events(w http.ResponseWriter, r *http.Request) {
	ws, ok := a.workspace(w, r, false)
	if !ok {
		return
	}
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{}) // long-lived: lift the server write timeout

	revs, cancel := a.hub.Subscribe(ws)
	defer cancel()

	var current int64
	if err := a.pool.QueryRow(r.Context(), `SELECT rev FROM workspaces WHERE id = $1`, ws).Scan(&current); err != nil {
		a.internal(w, r, err)
		return
	}

	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no") // disable proxy buffering (nginx)
	w.WriteHeader(http.StatusOK)

	send := func(rev int64) error {
		if _, err := fmt.Fprintf(w, "event: rev\ndata: {\"rev\":%d}\n\n", rev); err != nil {
			return err
		}
		return rc.Flush()
	}
	if send(current) != nil {
		return
	}
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case rev := <-revs:
			if send(rev) != nil {
				return
			}
		case <-ping.C:
			// A real event (not an SSE comment) so clients can detect a dead stream.
			if _, err := fmt.Fprint(w, "event: ping\ndata: {}\n\n"); err != nil || rc.Flush() != nil {
				return
			}
		}
	}
}
