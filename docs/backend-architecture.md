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
- Magic-link emails are printed in the `api` container log in development.

## Principles

- **Postgres is the source of truth.** Each device keeps a local copy and a queue of pending changes so it works offline.
- **Stateless API instances.** Any number can run behind a load balancer. Realtime fan-out goes through Postgres `LISTEN/NOTIFY`, so no sticky sessions and no Redis are needed to start.
- **Per-workspace serialization.** Writes to one workspace are ordered by a row lock on the workspace. Every change gets a unique, gap-free `rev`, and different workspaces never block each other.

## Data model

| Table | Purpose |
|---|---|
| `users` | One row per account (email, case-insensitive unique). |
| `login_tokens` | Magic-link tokens, stored as SHA-256 hashes, 15 min TTL, single use. |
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

- **Magic link by email.** No passwords to store or leak. The request endpoint always answers 202 so it cannot be used to discover accounts.
- **Browser/PWA:** `HttpOnly; SameSite=Lax` session cookie (`Secure` outside development). Mutating requests must also send the `X-Forestar-Client` header, which a cross-site form cannot set (CSRF protection).
- **Electron / scripts:** `Authorization: Bearer <token>`. The verify endpoint returns the token in the body only when the client sends `X-Forestar-Client: native`.
- **Rate limits** on login endpoints per IP and per email.

## AI

- `POST /api/v1/ai` with `{action: guide|breakdown|explore, context, variant}` streams suggestions as SSE (`draft` events, then `done` or `error`).
- Provider: any OpenAI-compatible API, SumoPod by default (`FORESTAR_AI_BASE_URL`, `SUMOPOD_API_KEY`, `FORESTAR_AI_MODEL`). The key lives only on the server.
- The model answers in JSON Lines, so each suggestion reaches the client as soon as its line is complete. Lines are validated and cleaned (length, priority 1-4, depth 2).
- Limits: a per-user rate limit and a daily quota (`FORESTAR_AI_DAILY_LIMIT`, default 200) in `ai_usage`, which also records tokens. Failed answers do not use quota.
- No key configured: the endpoint answers 503 and the app falls back to its offline suggestions.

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
