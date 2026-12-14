<p align="center">
  <img src="public/logo.svg" width="96" height="96" alt="Forestar logo" />
</p>

<h1 align="center">Forestar Outliner</h1>

<p align="center"><b>Grow your forest of knowledge.</b></p>

<p align="center">
  <a href="https://github.com/xpasqa/forestar-outliner/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/xpasqa/forestar-outliner/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="License: PolyForm Noncommercial 1.0.0" src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue" /></a>
</p>

<p align="center"><img src="public/og.png" width="720" alt="Forestar: Grow your forest of knowledge" /></p>

Forestar is an outliner shaped like a tree. Write the trunk first, then let branches and leaves grow on it. It mixes a fast, keyboard-first outline with todos, dates and priorities, works offline on every device, and brings AI right into your outline using your own API key.

## Why a tree?

Elon Musk once described how he learns quickly: treat knowledge as a *semantic tree*. Understand the fundamentals first, "the trunk and big branches, before you get into the leaves", or the details have nothing to hang on to.

Forestar is built in that shape:

| Word | In Forestar |
|---|---|
| **Trunk** | A top-level bullet: a project, a topic, a goal. Everything under it grows from it. |
| **Branch** | A bullet that groups leaves and shows how many of them bloomed. |
| **Leaf** | A task or a note. |
| **Seeds** | Where new ideas land when you plant them quickly, before you graft them onto a trunk. |
| **Bloomed** | Done. |
| **Fallen leaves** | Finished tasks, which you can hide. |
| **Forest** | Everything in your account. |

## Features

- **Outline at the speed of typing.** Enter, Tab and Shift+Tab to shape the tree; fold, zoom into any bullet, drag to move, undo everything.
- **Todos without leaving the outline.** Type `# ` to make a todo, `!1`–`!4` for priority, `@tom` or `@fri` for a date. Today, This week, Board (To do / Doing / Bloomed) and Priority views collect them from every trunk.
- **AI in your outline** (bring your own key):
  - *Grow branches*: break a bullet into concrete steps, as a draft you accept or discard.
  - *Grow leaves*: questions, angles and risks to think a bullet through.
  - *Guide me*: what to do next, based on what's done and what's open.
  - *What should I do now?*: three picks from all your open tasks, each with a reason.
  - *Plant a seed*: type a note the way you talk ("tomorrow 3pm team meeting, important") and it becomes a tidy task with the right date, priority and trunk.
  - *Graft into trunks*: sort your Seeds into the trunks they belong to.
- **Offline first, synced everywhere.** Everything is stored on your device and syncs in real time once you sign in. Edits made offline are sent when you are back.
- **Installable.** A PWA for phones and desktop, with a quick "Plant a seed" shortcut.
- **Yours to shape.** System, Light, Dark and Cream themes, two fonts, six accent colours.
- **Private by design.** Passwords are hashed with argon2id, sessions live in HttpOnly cookies, and your AI key is encrypted on the server and never shown again.

## Desktop app (macOS and Windows)

Download from [Releases](https://github.com/xpasqa/forestar-outliner/releases/latest): one universal `.dmg` for Mac (Apple Silicon and Intel), or the Windows `-setup.exe` / `.msi`. It is a light [Tauri](https://tauri.app) window (a few MB) around forestar.my.id, so it updates with the web app.

The apps are not signed yet. On Mac, open it once, then **System Settings → Privacy & Security → Open Anyway**. On Windows, if SmartScreen appears, click **More info → Run anyway**.

To build it yourself (needs Rust): `cd desktop && pnpm install && pnpm build`.

## Quick start

Requirements: Node 20+, [pnpm](https://pnpm.io), Go 1.26+ and Docker.

```bash
git clone https://github.com/xpasqa/forestar-outliner.git
cd forestar-outliner
pnpm install

# One-time: a secret that encrypts users' AI keys (keep it, never change it)
echo "FORESTAR_SECRET_KEY=$(openssl rand -base64 32)" > .env

docker compose up --build -d   # Postgres + API on http://localhost:8080
pnpm dev                       # homepage on http://localhost:1420, app on /app/
```

You can use the app straight away without an account. To sync, create an account with an email and password from the sidebar.

To use AI, open **Settings** (⌘,) → **AI** and add your provider's URL, a model and your API key. Any OpenAI-compatible provider works.

The PWA (service worker, install, offline) only runs in a production build:

```bash
pnpm build && pnpm preview     # http://localhost:4173
```

## Keyboard shortcuts

| Key | Action |
|---|---|
| Q | Plant a seed (quick add) |
| Enter / Tab / ⇧Tab | New bullet / indent / outdent |
| ⌘Enter | Bloom (complete), or turn into a todo |
| ⌘J | AI and bullet actions (priority, due date, duplicate, delete) |
| ⌘K | Search (filters: `!1`, `is:open`, `is:done`, `is:todo`, `@today`, `@overdue`) |
| ⌘] / ⌘[ | Zoom in / out |
| ⌘↑ / ⌘↓ | Fold / unfold |
| ⌘⇧↑ / ⌘⇧↓ | Move bullet up / down |
| ⌘Z / ⌘⇧Z | Undo / redo |
| ⌘\ | Show / hide the sidebar |
| ⌘, | Settings |

## Inline syntax

| Type | Result |
|---|---|
| `# ` or `[] ` at the start | Todo (`[x] ` for a bloomed one) |
| `!1` … `!4` | Priority 1 (most urgent) to 4 |
| `@today`, `@tom`, `@weekend`, `@nextweek`, `@nextmonth` | Due date |
| `@mon` … `@sun` | Next occurrence of that day |
| `@+3` | Three days from now |
| `@20/12`, `@2027-01-05` | A specific date |

## How it works

```
 Phone (PWA) ─┐                       ┌─ Postgres (source of truth)
 Browser ─────┼─ HTTPS ─ Go API ──────┤
 Desktop ─────┘   (+ live updates)    └─ LISTEN/NOTIFY to every API instance
```

- **Web app**: React, TypeScript and Zustand. Data lives in IndexedDB; a service worker keeps the app usable offline.
- **Sync**: each change is a small operation on one bullet. Conflicts resolve per field (the latest edit wins, by hybrid logical clock); sibling order uses fractional indexing, so concurrent inserts and moves don't collide.
- **API**: Go and Postgres. Email and password accounts (argon2id), workspaces with roles, server-sent events for live updates, and an AI proxy that calls the user's own provider.

Read more in [docs/backend-architecture.md](docs/backend-architecture.md).

### Project layout

| Path | What it is |
|---|---|
| `index.html`, `src/landing/` | Homepage |
| `app/index.html`, `src/` | The app |
| `src/sync/` | Offline-first sync engine |
| `server/` | Go API (auth, sync, realtime, AI) |
| `desktop/` | macOS app (Electron) |
| `deploy/fisip/` | Production deploy (GHCR image, shared Caddy + Postgres) |
| `docs/` | Design notes |

## Self-hosting

**Free hosting recipe:** Cloudflare Pages + an Oracle Cloud Always Free VM, step by step in [docs/deploy.md](docs/deploy.md).

Forestar runs anywhere Docker does. `docker compose up -d` starts Postgres and the API; serve the built web app (`pnpm build` → `dist/`) from the same origin as the API, behind HTTPS.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (required) |
| `FORESTAR_SECRET_KEY` | Encrypts users' AI keys; 32 random bytes, base64 (required for AI) |
| `FORESTAR_ENV` | `dev` or `prod` (`prod` makes session cookies `Secure`) |
| `FORESTAR_BASE_URL` | Public URL of the web app |
| `FORESTAR_ADDR` | Listen address (default `:8080`) |
| `FORESTAR_ALLOWED_ORIGINS` | Extra origins allowed to call the API (comma-separated) |
| `FORESTAR_TRUST_PROXY` | `true` behind a reverse proxy you control |
| `FORESTAR_AI_ALLOW_PRIVATE` | `true` only to reach a local model; keep unset on public servers |

There is no password-reset email yet: users change their password in Settings while signed in. See [SECURITY.md](SECURITY.md) for hardening notes.

## Tests

```bash
pnpm exec tsc --noEmit && pnpm test && pnpm build
cd server && go vet ./... && \
  TEST_DATABASE_URL='postgres://bulet:bulet@localhost:5433/bulet_test?sslmode=disable' go test ./...
```

CI runs all of these, plus the API Docker build, on every pull request.

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and look for issues labelled **good first issue**. Please follow the [code of conduct](CODE_OF_CONDUCT.md), and report security problems privately as described in [SECURITY.md](SECURITY.md).

## License

Forestar Outliner is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE). You may use, study, change, share and self-host it for any noncommercial purpose: personal use, study and research, hobby projects, and use by schools, universities, charities, public research and government institutions. Commercial use is not permitted. Keep the [NOTICE](NOTICE) with any copy you share.

Forestar was made as a tool for human progress and for making knowledge easier to reach, not as a product to sell.
