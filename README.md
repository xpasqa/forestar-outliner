# Forestar

Grow your forest of knowledge

An outliner shaped like a tree: every first-level bullet is a trunk, everything under it grows as branches and leaves, with todos (priorities, dates, Today / This week / Board views) and AI that helps you break work down, tidy quick notes, pick what to do next and graft your seeds onto the right trunk.

- **Web app / PWA**: React + TypeScript + Zustand. Installable on phones and desktop, works offline (IndexedDB + service worker).
- **API**: Go + Postgres. Magic-link sign-in, offline-first sync with realtime updates, AI proxy (any OpenAI-compatible provider).

Design notes: [docs/backend-architecture.md](docs/backend-architecture.md).

## Run locally

```bash
pnpm install
docker compose up --build -d   # Postgres + API on :8080 (sign-in links appear in `docker compose logs api`)
pnpm dev                       # homepage on http://localhost:1420, app on /app/
```

First run: create `.env` with an encryption secret for users' AI keys:

```bash
echo "FORESTAR_SECRET_KEY=$(openssl rand -base64 32)" > .env
```

AI is bring-your-own-key: sign in, open Settings (⌘,) and add your key from any OpenAI-compatible provider.

PWA (service worker, install, offline) only runs in a production build:

```bash
pnpm build && pnpm preview     # http://localhost:4173
```

## Tests

```bash
pnpm test                                                                  # sync model (Vitest)
cd server && TEST_DATABASE_URL='postgres://bulet:bulet@localhost:5433/bulet_test?sslmode=disable' go test ./...
```

## Vocabulary

| Word | Meaning |
|---|---|
| Trunk | A top-level bullet; everything under it grows from it |
| Branch | A bullet that groups leaves and shows how many bloomed |
| Leaf | A task or note |
| Seeds | Where newly planted ideas land before you graft them onto a trunk |
| Bloomed | Done |
| Fallen leaves | Finished tasks you can hide |
| Forest | Your account's whole outline |

## Shortcuts

| Key | Action |
|---|---|
| Q | Plant a seed (AI tidies dates, priority and trunk) |
| Enter / Tab / ⇧Tab | New bullet / indent / outdent |
| ⌘Enter | Complete (or turn into a todo) |
| ⌘K | Search (filters: `!1`, `is:open`, `is:done`, `is:todo`, `@today`, `@overdue`) |
| ⌘J | AI & bullet actions (guide, grow branches, grow leaves) |
| ⌘] / ⌘[ | Zoom in / out |
| ⌘↑ / ⌘↓ | Collapse / expand |
| ⌘⇧↑ / ⌘⇧↓ | Move bullet up / down |
| ⌘Z / ⌘⇧Z | Undo / redo |
| ⌘, | Settings (theme, font, accent) |

## Inline syntax

`# ` or `[] ` at the start makes a todo. `!1`–`!4` sets priority. Dates: `@today`, `@tom`, `@weekend`, `@nextweek`, `@nextmonth`, `@mon`…`@sun`, `@+3`, `@20/12`, `@2027-01-05`.

## Self-hosting

Forestar runs anywhere Docker does: `docker compose up -d` starts Postgres and the API. Serve the built web app (`pnpm build` → `dist/`) from the same origin as the API, set `FORESTAR_ENV=prod`, `FORESTAR_BASE_URL` and `FORESTAR_SECRET_KEY`, and put it behind HTTPS. See [SECURITY.md](SECURITY.md) for hardening notes.

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); look for **good first issue** labels if you're new. Please follow the [code of conduct](CODE_OF_CONDUCT.md) and report security problems privately ([SECURITY.md](SECURITY.md)).

## License

Forestar is free software under the [GNU Affero General Public License v3.0](LICENSE). You can use, study, change and self-host it. If you run a modified version as a service for others, you must share your changes under the same license.
