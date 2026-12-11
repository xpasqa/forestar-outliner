# Forestar backend architecture

Clients: web/PWA (phone) and Electron (desktop), all offline-first, all syncing to one Go API backed by Postgres.

```
 PWA (IndexedDB) ─┐                    ┌─ Postgres (source of truth)
                  ├─ HTTPS ─ Go API ───┤
 Electron ────────┘   (+ SSE push)     └─ LISTEN/NOTIFY fan-out to every API instance
```

## Running locally (Docker)

```bash
docker compose up --build
```

- API: http://localhost:8080 (health: `/healthz`, `/readyz`)
- Postgres: `localhost:5433`, user/password/db `bulet`

## Principles

- **Postgres is the source of truth.** Each device keeps a local copy and a queue of pending changes so it works offline.
- **Stateless API instances.** Any number can run behind a load balancer. Realtime fan-out goes through Postgres `LISTEN/NOTIFY`, so no sticky sessions and no Redis are needed to start.
- **Per-workspace serialization.** Writes to one workspace are ordered by a row lock on the workspace. Every change gets a unique, gap-free `rev`, and different workspaces never block each other.

## Data model

| Table | Purpose |
|---|---|
| `users` | One row per account (email, case-insensitive unique). |
| `users.password_hash` | argon2id hash (salt and parameters stored with it). |
| `sessions` | Opaque session tokens (SHA-256 hashed), 30 days, sliding. |
| `workspaces` | A tree of bullets. `rev` is the workspace's change counter. |
| `workspace_members` | `owner` / `editor` / `viewer` per user. Ready for sharing. |
| `nodes` | One row per bullet. Position is `parent_id` + `sort_key` (fractional index), never a children array. |
| `applied_ops` | Op ids already applied, so a retried push is a no-op (idempotency). |

`parent_id = 'root'` means a first-level bullet (a project). Deleted bullets are tombstones (`deleted = true`) so other devices learn about the delete.

## Sync protocol

Every change is an **op**: a set of fields for one node, stamped with a hybrid logical clock (HLC).

```json
{ "id": "op-uuid", "node": "node-id", "ts": "1765432100000-0001-deviceA",
  "set": { "text": "Buy milk", "done": true, "position": { "parent": "root", "sort": "a0V" } } }
```

- **Fields:** `text`, `todo`, `done`, `doing`, `priority`, `due`, `section`, `collapsed`, `deleted`, `position`.
- **Conflict rule:** last writer wins per field, by HLC. Two devices editing different fields of the same bullet both keep their change. `position` (parent + sort key) is one field, so a move is atomic.
- **Creates** are ops on a node that does not exist yet.
- **Moves that would create a cycle,** or that target a missing parent, are rejected for that field. The client then pulls and converges.
- **Push:** `POST /api/v1/workspaces/{ws}/ops` with up to 500 ops. Idempotent by op id.
- **Pull:** `GET /api/v1/workspaces/{ws}/changes?since=<rev>` returns node rows with `rev > since`, paged in rev order.
- **Realtime:** `GET /api/v1/workspaces/{ws}/events` (Server-Sent Events) sends the latest `rev` after each commit. The client pulls when it sees a higher rev.

Pull returns state, not ops, so a device that was offline for a month catches up in a few pages instead of replaying history.

## Auth

- **Email and password.** Passwords are hashed with argon2id (19 MiB, 2 passes; parameters stored in each hash so they can be raised later). Sign-in answers "wrong email or password" with the same timing whether or not the account exists.
- **Endpoints:** `POST /api/v1/auth/signup`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `POST /api/v1/auth/password` (change; signs out every other session).
- **Browser/PWA:** `HttpOnly; SameSite=Lax` session cookie (`Secure` outside development). Sign-in, sign-up and every cookie-authenticated write must send the `X-Forestar-Client` header, which a cross-site form cannot set (CSRF and login-CSRF protection).
- **Electron / scripts:** `Authorization: Bearer <token>`. Sign-in returns the token in the body only when the client sends `X-Forestar-Client: native`.
- **Rate limits** per IP and per email on sign-in and sign-up.
- No password-reset email yet; it needs a mail provider.

## AI (bring your own key)

- Each user adds their own OpenAI-compatible provider in Settings: URL, model and API key. There is no server-wide key.
- Keys are stored in `user_ai_settings`, encrypted with AES-256-GCM using `FORESTAR_SECRET_KEY` and bound to the user id. Only a hint like `sk-…a1b2` is ever returned.
- Provider URLs are user-controlled, so the server only connects to public addresses (checked on the resolved IP at connect time, covering redirects and DNS rebinding) and only over https. `FORESTAR_AI_ALLOW_PRIVATE=true` relaxes this for local models and tests.
- Endpoints: `GET/PUT/DELETE /api/v1/ai/settings`, `POST /api/v1/ai/settings/test`, and the AI actions `POST /api/v1/ai` (streaming suggestions), `/ai/parse`, `/ai/focus`, `/ai/triage`.
- The model answers in JSON Lines (suggestions) or a JSON object (parse/focus/triage); output is validated and cleaned before it reaches the app.
- A per-user rate limit applies; `ai_usage` records requests and tokens. No daily quota, since users pay their own provider.
- No key saved: AI endpoints answer 503 `ai_not_configured` and the app uses its built-in offline suggestions.

## Operations

- Structured JSON logs (`log/slog`) with request ids.
- `/healthz` (process up) and `/readyz` (database reachable).
- Migrations are embedded in the binary and run at startup under a Postgres advisory lock, so several instances can start at once safely.
- Graceful shutdown drains in-flight requests and closes SSE streams.

## Roadmap after this foundation

1. AI proxy (`/api/v1/ai`) with per-user quotas and streaming.
2. ~~Frontend sync client~~ done: `src/sync/` (IndexedDB, outbox, HLC, fractional indexing, SSE with watchdog).
3. Serve the built frontend same-origin in production (Go static handler or reverse proxy); in development Vite proxies `/api`.
4. Sharing: invites into `workspace_members`.
4. Tombstone and `applied_ops` cleanup jobs, metrics (Prometheus), OAuth (Google/Apple), real email provider.
