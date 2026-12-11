# Ranting

A Workflowy-style outliner with todos (priority, due dates, todo sections) and AI actions (guide, break down, explore).
Prototype: React + TypeScript + Zustand, wrapped with Tauri 2 for the Mac app.

## Run

```bash
pnpm install
pnpm dev          # web version at http://localhost:1420
pnpm tauri dev    # Mac app (needs Rust: https://rustup.rs)
pnpm tauri build  # build .app / .dmg
```

## Structure

| File | What it does |
|---|---|
| `src/store.ts` | All outline data & actions (normalized tree, undo/redo, AI streaming into ghost nodes) |
| `src/lib/parse.ts` | Inline syntax: `# ` (or `[] `) to make a todo, `!1`–`!4`, `@today`, `@tom`, `@weekend`, `@nextweek`, `@nextmonth`, `@fri`, `@20/12`, `@+3` |
| `src/lib/ai.ts` | AI layer (mocked). Replace `runAi` with a backend call |
| `src/lib/storage.ts` | Persistence (localStorage now, SQLite via Tauri later) |
| `src/components/NodeItem.tsx` | Per-bullet editor + all keyboard shortcuts |
| `src/components/CommandMenu.tsx` | ⌘J menu: AI and bullet actions |
| `src/components/SearchPalette.tsx` | ⌘K search palette with filters |
| `src/components/TaskView.tsx` | Today / Priority 1 / Overdue / All todos views |

## Shortcuts

| Key | Action |
|---|---|
| Enter / Tab / ⇧Tab | New bullet / indent / outdent |
| ⌫ at line start | Merge into previous bullet / delete empty bullet |
| ⌘Enter | Complete (or turn into a todo) |
| ⌘K / ⌘F | Search (filters: `!1`, `is:open`, `is:done`, `is:todo`, `@today`, `@overdue`) |
| ⌘J | AI & bullet actions (G = guide, B = break down, E = explore) |
| Drag a bullet dot | Move it: drop on the top half = above, bottom half = below, bottom-right = inside |
| ⌘] / ⌘[ | Zoom in / out |
| ⌘↑ / ⌘↓ | Collapse / expand |
| ⌘⇧↑ / ⌘⇧↓ | Move bullet up / down |
| ⌘Z / ⌘⇧Z | Undo / redo |

## Date tokens

| Token | Resolves to |
|---|---|
| `@today` | Today |
| `@tom`, `@tmr`, `@tomorrow` | Tomorrow |
| `@weekend` | Coming Saturday (today if it's the weekend) |
| `@nextweek` | Next Monday |
| `@nextmonth` | 1st of next month |
| `@mon` … `@sun` | Next occurrence of that weekday |
| `@+3` | 3 days from now |
| `@20/12`, `@2027-01-05` | That date (day/month) |
