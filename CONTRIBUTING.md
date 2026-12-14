# Contributing to Forestar Outliner

Thanks for helping Forestar grow. Bug reports, ideas, docs, translations and code are all welcome.

## Before you start

- **Small fix?** Open a pull request directly.
- **Bigger change** (new feature, new dependency, data model or sync changes)? Open an issue first so we can agree on the shape before you spend time on it.
- Look for issues labelled **good first issue** if you're new here.

## Run it locally

You need Node 20+, pnpm, Go 1.26+ and Docker. Clone https://github.com/xpasqa/forestar-outliner, then:

```bash
pnpm install
echo "FORESTAR_SECRET_KEY=$(openssl rand -base64 32)" > .env
docker compose up --build -d   # Postgres + API on :8080
pnpm dev                       # homepage on http://localhost:1420, app on /app/
```

Create an account from the sidebar (email + password) to try sync. AI is bring-your-own-key: sign in and add a key in Settings (⌘,).

## Tests

Please run these before opening a pull request. CI runs them too.

```bash
pnpm exec tsc --noEmit   # types
pnpm test                # sync model (Vitest)
pnpm build               # production build, PWA included
cd server && go vet ./... && \
  TEST_DATABASE_URL='postgres://bulet:bulet@localhost:5433/bulet_test?sslmode=disable' go test ./...
```

Add or update tests when you change behaviour, especially in `src/sync/` (sync model) and `server/` (API, auth, sync, AI).

## Where things live

| Path | What it is |
|---|---|
| `index.html`, `src/landing/` | Homepage |
| `app/index.html`, `src/` | The app (React + Zustand) |
| `src/sync/` | Offline-first sync: IndexedDB, outbox, fractional indexing, HLC |
| `server/` | Go API: auth, sync, realtime, AI proxy |
| `docs/backend-architecture.md` | How sync, auth and AI work |

## Style

- Keep changes focused; one topic per pull request.
- Follow the code around you. Go: `gofmt`. TypeScript: strict mode, no unused code.
- UI copy is English and uses the tree vocabulary (trunk, branch, leaf, seeds, bloomed). See the table in the README.
- Commit messages: a short summary line, then what changed and why.

## Pull requests

1. Fork and create a branch from `main`.
2. Make your change with tests.
3. Make sure CI is green.
4. Describe what changed and how you checked it (screenshots help for UI).

By contributing you agree that your contribution is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE), the same license as the project, and that the maintainer may offer the project under other terms in the future.

## Security

Please don't report security problems in public issues. See [SECURITY.md](SECURITY.md).

## Code of conduct

Be kind. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
