import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { ROOT, VAULT, type AiAction, type Nodes, type OutlineNode, type Priority, type Status, type View } from "./types";
import { AiError, runAi, type AiContext, type ChatMessage, type DraftNode } from "./lib/ai";
import { addDays, todayISO } from "./lib/dates";
import { findInbox, inVault, migrateTopLevelTasks, normalizeProjects, renameInboxToSeeds } from "./lib/project";

export interface FocusRequest {
  id: string;
  caret: number | "end";
  tick: number;
}

export type DropPos = "before" | "after" | "inside";

export interface DropTarget {
  overId: string;
  pos: DropPos;
}

export interface MenuState {
  id: string;
  x: number;
  y: number;
}

interface State {
  nodes: Nodes;
  zoomId: string;
  view: View;
  hideCompleted: boolean;
  focus: FocusRequest | null;
  menu: MenuState | null;
  dragId: string | null;
  drop: DropTarget | null;
  searchOpen: boolean;
  aiRunning: Record<string, AiAction>;
  aiVariant: Record<string, number>;
  /** Last AI failure per bullet, shown under it until dismissed or retried. */
  aiError: Record<string, string>;
  past: Nodes[];
  future: Nodes[];
  lastEdit: { id: string; at: number } | null;

  setText: (id: string, text: string) => void;
  patch: (id: string, patch: Partial<OutlineNode>) => void;
  split: (id: string, caret: number) => void;
  indent: (id: string, caret: number) => void;
  outdent: (id: string, caret: number) => void;
  backspaceAtStart: (id: string) => boolean;
  moveSibling: (id: string, dir: -1 | 1, caret: number) => void;
  focusSibling: (id: string, dir: -1 | 1, caret: number | "end") => void;
  pasteLines: (id: string, caret: number, lines: string[]) => void;
  toggleCollapse: (id: string, collapsed?: boolean) => void;
  startDrag: (id: string) => void;
  setDrop: (drop: DropTarget | null) => void;
  endDrag: () => void;
  moveNode: (id: string, targetId: string, pos: DropPos) => void;
  setSearchOpen: (open: boolean) => void;
  toggleDone: (id: string) => void;
  /** Plant a todo on a trunk (Seeds by default, created if needed). Returns its id. */
  capture: (input: { text: string; due?: string; priority?: Priority; projectId?: string }) => string;
  /** Move a bullet to the end of a project. */
  moveToProject: (id: string, projectId: string) => void;
  setStatus: (id: string, status: Status) => void;
  toggleSection: (id: string) => void;
  /** Delete a bullet and everything under it (undoable). */
  remove: (id: string) => void;
  /** Copy a bullet and everything under it, right below the original. */
  duplicate: (id: string) => void;
  /** Move every completed todo out of the outline into the Logbook. Returns how many. */
  logCompleted: () => number;
  /** Take a todo out of the Logbook: back in the outline, not done. */
  unlog: (id: string) => void;
  /** Add todos to the trunk with this name (created if missing). Returns the trunk id. */
  addTodosTo: (trunkName: string, items: { text: string; due?: string; priority?: Priority }[]) => string;
  /** Save a Home conversation under the "Talks" trunk (created if missing). Returns its bullet id. */
  saveTalk: (title: string, lines: string[]) => string;
  /** Go to the Vault trunk (created on first use). The PIN gate is in the UI. */
  openVault: () => void;
  /** Remove a top-level trunk that was left with no name and nothing inside. */
  dropEmptyTrunk: (id: string) => void;
  addChild: (parentId: string, atStart?: boolean) => void;
  requestFocus: (id: string, caret?: number | "end") => void;
  zoomTo: (id: string) => void;
  setView: (view: View) => void;
  setHideCompleted: (v: boolean) => void;
  openMenu: (menu: MenuState) => void;
  closeMenu: () => void;
  undo: () => void;
  redo: () => void;

  /** Ask the AI about a bullet; a Guide chat conversation makes it lay out the agreed plan. */
  startAi: (id: string, action: AiAction, conversation?: ChatMessage[]) => Promise<void>;
  cancelAi: (id: string) => void;
  dismissAiError: (id: string) => void;
  acceptGhost: (id: string) => void;
  discardGhost: (id: string) => void;
  acceptAll: (parentId: string) => void;
  discardAll: (parentId: string) => void;
  retryAi: (parentId: string) => void;

  /** Replace the whole tree (startup, account switch). Clears undo history. */
  hydrate: (nodes: Nodes, hideCompleted?: boolean) => void;
  /** Apply changes from the server. Not an undoable step. */
  applyRemote: (fn: (nodes: Nodes) => void) => void;
}

const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

function makeNode(parentId: string | null, partial: Partial<OutlineNode> = {}): OutlineNode {
  return { id: uid(), text: "", parentId, children: [], createdAt: Date.now(), ...partial };
}

/** Visible bullets (DFS) under `zoomId`, respecting collapse and the completed filter. */
/** Record the day a todo is completed (Logbook); undoing clears it. */
function markDone(n: OutlineNode) {
  if (n.done) {
    delete n.doing;
    n.doneOn ??= todayISO();
  } else {
    delete n.doneOn;
    delete n.logged;
  }
}

/** Completed todos still in the outline (not inside something already logged). */
export function readyToLog(nodes: Nodes): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    for (const c of nodes[id]?.children ?? []) {
      const n = nodes[c];
      if (!n || n.ghost || n.logged || c === VAULT) continue;
      if (n.todo && n.done) out.push(c);
      walk(c);
    }
  };
  walk(ROOT);
  return out;
}

/** What the AI is told about a bullet: its text, path, siblings and children. */
export function aiContextFor(nodes: Nodes, id: string): AiContext {
  const node = nodes[id];
  const parent = node?.parentId ? nodes[node.parentId] : null;
  return {
    text: node?.text ?? "",
    path: ancestors(nodes, id)
      .filter((a) => a.id !== ROOT)
      .map((a) => a.text),
    siblings: (parent?.children ?? []).filter((c) => c !== id).map((c) => nodes[c]?.text ?? ""),
    children: (node?.children ?? [])
      .map((c) => nodes[c])
      .filter((c) => c && !c.ghost)
      .map((c) => ({ text: c.text, done: c.done, priority: c.priority, todo: c.todo })),
  };
}

export function visibleOrder(nodes: Nodes, zoomId: string, hideCompleted: boolean): string[] {
  const out: string[] = [];
  const walk = (id: string) => {
    for (const c of nodes[id]?.children ?? []) {
      const n = nodes[c];
      if (!n || n.logged || (zoomId === ROOT && c === VAULT) || (hideCompleted && n.done)) continue;
      out.push(c);
      if (!n.collapsed) walk(c);
    }
  };
  walk(zoomId);
  return out;
}

export function ancestors(nodes: Nodes, id: string): OutlineNode[] {
  const out: OutlineNode[] = [];
  let p = nodes[id]?.parentId;
  while (p) {
    const n = nodes[p];
    if (!n) break;
    out.unshift(n);
    p = n.parentId;
  }
  return out;
}

function removeSubtree(nodes: Nodes, id: string) {
  const n = nodes[id];
  if (!n) return;
  n.children.forEach((c) => removeSubtree(nodes, c));
  if (n.parentId && nodes[n.parentId]) {
    const sib = nodes[n.parentId].children;
    const i = sib.indexOf(id);
    if (i >= 0) sib.splice(i, 1);
  }
  delete nodes[id];
}

function insertDraft(nodes: Nodes, parentId: string, d: DraftNode, batch: string, action: AiAction) {
  const parent = nodes[parentId];
  const node = makeNode(parentId, {
    text: d.text,
    todo: d.todo || undefined,
    priority: d.priority,
    ghost: { batch, action },
  });
  nodes[node.id] = node;
  parent.children.push(node.id);
  d.children?.forEach((c) => insertDraft(nodes, node.id, c, batch, action));
}

function clearGhost(nodes: Nodes, id: string) {
  const n = nodes[id];
  if (!n) return;
  delete n.ghost;
  n.children.forEach((c) => clearGhost(nodes, c));
}

/** The coming Friday (today if it is Friday). */
function nextFriday(today: string): string {
  const dow = new Date(today + "T00:00:00").getDay();
  return addDays(today, (5 - dow + 7) % 7);
}

export function seed(): { nodes: Nodes } {
  const nodes: Nodes = {};
  const root = makeNode(null, { id: ROOT, text: "Home" });
  nodes[ROOT] = root;
  const t = todayISO();
  const add = (parentId: string, text: string, extra: Partial<OutlineNode> = {}) => {
    const n = makeNode(parentId, { text, ...extra });
    nodes[n.id] = n;
    nodes[parentId].children.push(n.id);
    return n.id;
  };

  // Tokens are shown in quotes (“!1”) so editing these lines never triggers them.
  const start = add(ROOT, "Start here 🌱");
  const basics = add(start, "Writing: every line is a bullet");
  add(basics, "Enter adds a bullet. Tab tucks it under the one above, Shift+Tab pulls it back out");
  add(basics, "Top-level bullets are Trunks, your projects. Everything inside belongs to that trunk");
  add(basics, "Click a bullet’s dot to zoom in. ⌘[ (or ‹ on your phone) goes back up");
  add(basics, "Drag a dot to move a bullet. ⌘↑ / ⌘↓ collapse and expand, ⌘Z undoes");

  const todos = add(start, "Todos: start a line with “#” and a space");
  add(todos, "Typing “# Buy milk” turns the line into a todo with a checkbox");
  add(todos, "Like this one: tick it, or press ⌘Enter, to finish it", { todo: true });
  add(todos, "Finished todos are Bloomed. “Hide completed” in the top bar tucks them away");

  const prio = add(start, "Priority: type “!1” to “!4”, then a space");
  add(prio, "“!1” is Important (red), “!2” high, “!3” medium, “!4” low");
  add(prio, "Click the P chip on a todo to change it. Important todos are listed in Important");
  add(prio, "Pay the electricity bill", { todo: true, priority: 1 });

  const dates = add(start, "Due dates: type “@” and a date, then a space");
  add(dates, "Words: “@today”, “@tom”, “@weekend”, “@nextweek”, “@nextmonth”");
  add(dates, "Days: “@mon” … “@sun” (the next one coming)");
  add(dates, "Exact: “@20/12” (20 December), “@2026-12-20”, or “@+3” for three days from now");
  add(dates, "Dated todos show up in Today and This week. Late ones turn red in Overdue");
  add(dates, "Call the dentist", { todo: true, due: addDays(t, 1) });

  const combo = add(start, "Mix them in one line: “#” at the start, then “!1” and “@fri” anywhere");
  add(combo, "The tokens turn into the checkbox and chips and disappear from the text, leaving this:");
  add(combo, "Send the report", { todo: true, priority: 1, due: nextFriday(t) });

  const more = add(start, "Capture, search and AI");
  add(more, "Plant a seed (Q, or + on your phone) to jot something fast. It lands in Seeds");
  add(more, "From Seeds, “Graft into trunks” files each seed into the right trunk");
  add(more, "⌘K searches everything. Board shows todos as Task, Process and Bloomed");
  add(more, "⌘J on any bullet opens actions: AI can guide, grow branches (break it down) or grow leaves (explore)");
  add(more, "AI uses your own API key: add it in Settings → AI");

  // A small example trunk, so the views have something to show.
  const week = add(ROOT, "My first trunk", { section: true });
  add(week, "Rename this trunk and make it yours");
  add(week, "Plan the week", { todo: true, priority: 2, due: t });
  add(week, "Read 20 pages", { todo: true, due: addDays(t, 2) });
  add(week, "Try the Board view", { todo: true, doing: true });
  return { nodes };
}

const controllers: Record<string, AbortController> = {};
const HISTORY_LIMIT = 100;

/** Empty tree shown until `hydrate` loads the real one (see sync/engine.ts). */
export function emptyTree(): Nodes {
  return { [ROOT]: makeNode(null, { id: ROOT, text: "Home" }) };
}

/** Prepare a loaded tree: older data fixes, project rules. */
export function prepareTree(nodes: Nodes): Nodes {
  if (!nodes[ROOT]) Object.assign(nodes, emptyTree());
  migrateTopLevelTasks(nodes, uid);
  renameInboxToSeeds(nodes);
  renameOldProductName(nodes);
  normalizeProjects(nodes);
  return nodes;
}

/** The app was called Bulet once: fix the sample trunks saved back then. */
function renameOldProductName(nodes: Nodes) {
  for (const n of Object.values(nodes)) {
    if (n.text === "Welcome to Bulet 👋") n.text = "Welcome to Forestar 👋";
    else if (n.text === "Ship Bulet v0.1") n.text = "Ship Forestar v0.1";
  }
}

const initial = { nodes: emptyTree(), hideCompleted: false };

export const useStore = create<State>()(
  immer((set, get) => {
    /** Push an undo snapshot, then run the mutation. */
    const commit = (fn: (s: State) => void) => {
      const snap = get().nodes;
      set((s) => {
        s.past.push(snap);
        if (s.past.length > HISTORY_LIMIT) s.past.shift();
        s.future = [];
        s.lastEdit = null;
        fn(s as State);
        normalizeProjects(s.nodes);
      });
    };

    const focusReq = (s: State, id: string, caret: number | "end") => {
      s.focus = { id, caret, tick: (s.focus?.tick ?? 0) + 1 };
    };

    return {
      nodes: initial.nodes,
      zoomId: ROOT,
      view: "home",
      hideCompleted: initial.hideCompleted,
      focus: null,
      menu: null,
      dragId: null,
      drop: null,
      searchOpen: false,
      aiRunning: {},
      aiVariant: {},
      aiError: {},
      past: [],
      future: [],
      lastEdit: null,

      setText: (id, text) => {
        const { lastEdit, nodes } = get();
        const now = Date.now();
        const coalesce = lastEdit && lastEdit.id === id && now - lastEdit.at < 1200;
        set((s) => {
          if (!coalesce) {
            s.past.push(nodes);
            if (s.past.length > HISTORY_LIMIT) s.past.shift();
            s.future = [];
          }
          s.lastEdit = { id, at: now };
          if (s.nodes[id]) s.nodes[id].text = text;
        });
      },

      patch: (id, p) =>
        commit((s) => {
          const n = s.nodes[id];
          if (!n) return;
          Object.assign(n, p);
          for (const k of Object.keys(p) as (keyof OutlineNode)[]) if (p[k] === undefined) delete n[k];
        }),

      split: (id, caret) =>
        commit((s) => {
          const n = s.nodes[id];
          const parent = n?.parentId ? s.nodes[n.parentId] : null;
          if (!n || !parent) return;
          const idx = parent.children.indexOf(id);

          // A trunk never spawns another trunk on Enter: its first bullet goes inside.
          // New trunks come only from "Add trunk".
          if (parent.id === ROOT) {
            const after = caret > 0 ? n.text.slice(caret) : "";
            if (caret > 0) n.text = n.text.slice(0, caret);
            const child = makeNode(id, { text: after });
            s.nodes[child.id] = child;
            n.children.unshift(child.id);
            n.collapsed = false;
            focusReq(s, child.id, 0);
            return;
          }

          if (caret === 0 && n.text.length > 0) {
            const above = makeNode(parent.id);
            s.nodes[above.id] = above;
            parent.children.splice(idx, 0, above.id);
            focusReq(s, id, 0);
            return;
          }

          const after = n.text.slice(caret);
          n.text = n.text.slice(0, caret);
          if (n.children.length && !n.collapsed) {
            const child = makeNode(id, { text: after });
            s.nodes[child.id] = child;
            n.children.unshift(child.id);
            focusReq(s, child.id, 0);
          } else {
            const sib = makeNode(parent.id, { text: after });
            s.nodes[sib.id] = sib;
            parent.children.splice(idx + 1, 0, sib.id);
            focusReq(s, sib.id, 0);
          }
        }),

      indent: (id, caret) =>
        commit((s) => {
          const n = s.nodes[id];
          const parent = n?.parentId ? s.nodes[n.parentId] : null;
          if (!n || !parent) return;
          const idx = parent.children.indexOf(id);
          if (idx <= 0) return;
          const prev = s.nodes[parent.children[idx - 1]];
          parent.children.splice(idx, 1);
          prev.children.push(id);
          prev.collapsed = false;
          n.parentId = prev.id;
          focusReq(s, id, caret);
        }),

      outdent: (id, caret) =>
        commit((s) => {
          const n = s.nodes[id];
          const parent = n?.parentId ? s.nodes[n.parentId] : null;
          if (!n || !parent || parent.id === s.zoomId || !parent.parentId) return;
          const grand = s.nodes[parent.parentId];
          parent.children.splice(parent.children.indexOf(id), 1);
          grand.children.splice(grand.children.indexOf(parent.id) + 1, 0, id);
          n.parentId = grand.id;
          focusReq(s, id, caret);
        }),

      backspaceAtStart: (id) => {
        const { nodes, zoomId, hideCompleted } = get();
        const n = nodes[id];
        if (!n) return false;
        const vis = visibleOrder(nodes, zoomId, hideCompleted);
        const i = vis.indexOf(id);
        const prevId = vis[i - 1];
        const prev = prevId ? nodes[prevId] : null;

        if (!n.text && !n.children.length) {
          if (!prev && vis.length === 1) {
            if (n.todo) get().patch(id, { todo: undefined, done: undefined, priority: undefined, due: undefined });
            return true;
          }
          commit((s) => {
            removeSubtree(s.nodes, id);
            if (prev) focusReq(s, prev.id, "end");
            else if (vis[i + 1]) focusReq(s, vis[i + 1], 0);
          });
          return true;
        }
        if (n.todo && !n.text) {
          get().patch(id, { todo: undefined, done: undefined });
          return true;
        }
        if (!prev || n.children.length || prev.ghost || n.ghost) return false;
        if (prev.children.length && prev.children[0] !== id && !prev.collapsed) return false;
        commit((s) => {
          const p = s.nodes[prev.id];
          const at = p.text.length;
          p.text += n.text;
          removeSubtree(s.nodes, id);
          focusReq(s, p.id, at);
        });
        return true;
      },

      moveSibling: (id, dir, caret) =>
        commit((s) => {
          const n = s.nodes[id];
          const parent = n?.parentId ? s.nodes[n.parentId] : null;
          if (!n || !parent) return;
          const i = parent.children.indexOf(id);
          const j = i + dir;
          if (j < 0 || j >= parent.children.length) return;
          [parent.children[i], parent.children[j]] = [parent.children[j], parent.children[i]];
          focusReq(s, id, caret);
        }),

      focusSibling: (id, dir, caret) => {
        const { nodes, zoomId, hideCompleted } = get();
        const vis = visibleOrder(nodes, zoomId, hideCompleted);
        const target = vis[vis.indexOf(id) + dir];
        if (target) set((s) => focusReq(s as State, target, caret));
        else if (dir === -1 && zoomId !== ROOT) set((s) => focusReq(s as State, `title:${zoomId}`, caret));
      },

      pasteLines: (id, caret, lines) =>
        commit((s) => {
          const n = s.nodes[id];
          const parent = n?.parentId ? s.nodes[n.parentId] : null;
          if (!n || !parent || !lines.length) return;
          const clean = lines.map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean);
          if (!clean.length) return;
          const tail = n.text.slice(caret);
          n.text = n.text.slice(0, caret) + clean[0];
          let idx = parent.children.indexOf(id);
          let lastId = id;
          for (const text of clean.slice(1)) {
            const sib = makeNode(parent.id, { text });
            s.nodes[sib.id] = sib;
            parent.children.splice(++idx, 0, sib.id);
            lastId = sib.id;
          }
          const last = s.nodes[lastId];
          const at = last.text.length;
          last.text += tail;
          focusReq(s, lastId, at);
        }),

      toggleCollapse: (id, collapsed) =>
        set((s) => {
          const n = s.nodes[id];
          if (!n || !n.children.length) return;
          n.collapsed = collapsed ?? !n.collapsed;
        }),

      startDrag: (id) =>
        set((s) => {
          s.dragId = id;
          s.drop = null;
          s.menu = null;
        }),

      setDrop: (drop) => {
        const cur = get().drop;
        if (cur?.overId === drop?.overId && cur?.pos === drop?.pos) return;
        set((s) => {
          s.drop = drop;
        });
      },

      endDrag: () =>
        set((s) => {
          s.dragId = null;
          s.drop = null;
        }),

      moveNode: (id, targetId, pos) => {
        const { nodes } = get();
        const n = nodes[id];
        const target = nodes[targetId];
        if (!n || !target || id === targetId || !n.parentId) return;
        // A node cannot move into its own subtree.
        if (ancestors(nodes, targetId).some((a) => a.id === id)) return;
        if (pos !== "inside" && !target.parentId) return;
        commit((s) => {
          const node = s.nodes[id];
          const oldParent = s.nodes[node.parentId!];
          oldParent.children.splice(oldParent.children.indexOf(id), 1);
          let parent;
          if (pos === "inside") {
            parent = s.nodes[targetId];
            parent.children.unshift(id);
            parent.collapsed = false;
          } else {
            parent = s.nodes[s.nodes[targetId].parentId!];
            const idx = parent.children.indexOf(targetId) + (pos === "after" ? 1 : 0);
            parent.children.splice(idx, 0, id);
          }
          node.parentId = parent.id;
          s.dragId = null;
          s.drop = null;
        });
      },

      setSearchOpen: (open) =>
        set((s) => {
          s.searchOpen = open;
          if (open) s.menu = null;
        }),

      toggleDone: (id) =>
        commit((s) => {
          const n = s.nodes[id];
          if (!n || n.parentId === ROOT) return; // projects are not tasks
          if (!n.todo) {
            n.todo = true;
            n.done = false;
          } else n.done = !n.done;
          markDone(n);
        }),

      capture: ({ text, due, priority, projectId }) => {
        let created = "";
        commit((s) => {
          let pid = projectId && s.nodes[projectId]?.parentId === ROOT ? projectId : findInbox(s.nodes)?.id;
          if (!pid) {
            const inbox = makeNode(ROOT, { text: "Seeds", section: true });
            s.nodes[inbox.id] = inbox;
            s.nodes[ROOT].children.unshift(inbox.id);
            pid = inbox.id;
          }
          const n = makeNode(pid, { text, todo: true, due, priority });
          s.nodes[n.id] = n;
          s.nodes[pid].children.push(n.id);
          created = n.id;
        });
        return created;
      },

      moveToProject: (id, projectId) =>
        commit((s) => {
          const n = s.nodes[id];
          const target = s.nodes[projectId];
          if (!n || !target || !n.parentId || n.parentId === projectId) return;
          const from = s.nodes[n.parentId];
          from.children.splice(from.children.indexOf(id), 1);
          target.children.push(id);
          n.parentId = projectId;
        }),

      setStatus: (id, status) =>
        commit((s) => {
          const n = s.nodes[id];
          if (!n || n.parentId === ROOT) return;
          n.todo = true;
          n.done = status === "done";
          if (status === "doing") n.doing = true;
          else delete n.doing;
          markDone(n);
        }),

      logCompleted: () => {
        const ids = readyToLog(get().nodes);
        if (!ids.length) return 0;
        commit((s) => {
          const today = todayISO();
          for (const id of ids) {
            const n = s.nodes[id];
            if (!n) continue;
            n.logged = true;
            n.doneOn ??= today;
          }
        });
        return ids.length;
      },

      unlog: (id) =>
        commit((s) => {
          const n = s.nodes[id];
          if (!n) return;
          // Back into the outline where it was, as an open todo.
          delete n.logged;
          n.done = false;
          delete n.doneOn;
        }),

      remove: (id) => {
        const { nodes, zoomId, hideCompleted } = get();
        const n = nodes[id];
        if (!n || !n.parentId) return;
        const vis = visibleOrder(nodes, zoomId, hideCompleted);
        const i = vis.indexOf(id);
        commit((s) => {
          removeSubtree(s.nodes, id);
          s.menu = null;
          const neighbour = vis.slice(0, i).reverse().find((v) => s.nodes[v]) ?? vis.slice(i + 1).find((v) => s.nodes[v]);
          if (neighbour) focusReq(s, neighbour, "end");
          if (!s.nodes[s.zoomId]) s.zoomId = ROOT;
        });
      },

      addTodosTo: (trunkName, items) => {
        let trunkId = "";
        commit((s) => {
          const root = s.nodes[ROOT];
          const want = trunkName.trim().toLowerCase();
          trunkId =
            root.children.find((c) => c !== VAULT && s.nodes[c] && !s.nodes[c].ghost && s.nodes[c].text.trim().toLowerCase() === want) ?? "";
          if (!trunkId) {
            const t = makeNode(ROOT, { text: trunkName.trim() || "Seeds", section: true });
            s.nodes[t.id] = t;
            root.children.push(t.id);
            trunkId = t.id;
          }
          const trunk = s.nodes[trunkId];
          trunk.collapsed = false;
          for (const it of items) {
            const n = makeNode(trunkId, { text: it.text, todo: true, ...(it.due ? { due: it.due } : {}), ...(it.priority ? { priority: it.priority } : {}) });
            s.nodes[n.id] = n;
            trunk.children.push(n.id);
          }
        });
        return trunkId;
      },

      saveTalk: (title, lines) => {
        let id = "";
        commit((s) => {
          const root = s.nodes[ROOT];
          let talks = root.children.find((c) => s.nodes[c]?.text.trim().toLowerCase() === "talks" && !s.nodes[c].ghost);
          if (!talks) {
            const t = makeNode(ROOT, { text: "Talks", section: false });
            s.nodes[t.id] = t;
            root.children.push(t.id);
            talks = t.id;
          }
          const talk = makeNode(talks, { text: title, collapsed: true });
          s.nodes[talk.id] = talk;
          s.nodes[talks].children.unshift(talk.id); // newest first
          for (const line of lines) {
            const n = makeNode(talk.id, { text: line });
            s.nodes[n.id] = n;
            talk.children.push(n.id);
          }
          id = talk.id;
        });
        return id;
      },

      openVault: () => {
        if (!get().nodes[VAULT]) {
          set((s) => {
            const v = makeNode(ROOT, { id: VAULT, text: "Vault", section: true });
            s.nodes[VAULT] = v;
            s.nodes[ROOT].children.push(VAULT);
          });
        }
        get().zoomTo(VAULT);
      },

      dropEmptyTrunk: (id) => {
        const n = get().nodes[id];
        if (!n || n.parentId !== ROOT || n.text.trim() || n.children.length) return;
        // No focus move: the user is already going wherever they tapped.
        set((s) => {
          removeSubtree(s.nodes, id);
        });
      },

      duplicate: (id) =>
        commit((s) => {
          const n = s.nodes[id];
          const parent = n?.parentId ? s.nodes[n.parentId] : null;
          if (!n || !parent) return;
          const copy = (srcId: string, parentId: string): string => {
            const src = s.nodes[srcId];
            const c = makeNode(parentId, { ...src, id: uid(), parentId, children: [], ghost: undefined, createdAt: Date.now() });
            s.nodes[c.id] = c;
            c.children = src.children.filter((k) => !s.nodes[k]?.ghost).map((k) => copy(k, c.id));
            return c.id;
          };
          const newId = copy(id, parent.id);
          parent.children.splice(parent.children.indexOf(id) + 1, 0, newId);
          s.menu = null;
          focusReq(s, newId, "end");
        }),

      toggleSection: (id) =>
        commit((s) => {
          const n = s.nodes[id];
          if (!n) return;
          n.section = !n.section;
          if (n.section) n.collapsed = false;
        }),

      addChild: (parentId, atStart) =>
        commit((s) => {
          const p = s.nodes[parentId];
          if (!p) return;
          const child = makeNode(parentId);
          s.nodes[child.id] = child;
          if (atStart) p.children.unshift(child.id);
          else p.children.push(child.id);
          p.collapsed = false;
          focusReq(s, child.id, 0);
        }),

      requestFocus: (id, caret = "end") => set((s) => focusReq(s as State, id, caret)),

      zoomTo: (id) =>
        set((s) => {
          if (!s.nodes[id]) return;
          s.zoomId = id;
          s.view = "outline";
          s.menu = null;
          const first = s.nodes[id].children[0];
          if (first) focusReq(s as State, first, "end");
        }),

      setView: (view) =>
        set((s) => {
          s.view = view;
          s.menu = null;
        }),

      setHideCompleted: (v) =>
        set((s) => {
          s.hideCompleted = v;
        }),

      openMenu: (menu) =>
        set((s) => {
          s.menu = menu;
        }),
      closeMenu: () =>
        set((s) => {
          s.menu = null;
        }),

      undo: () =>
        set((s) => {
          const prev = s.past.pop();
          if (!prev) return;
          s.future.push(s.nodes);
          s.nodes = prev;
          s.lastEdit = null;
          if (!s.nodes[s.zoomId]) s.zoomId = ROOT;
        }),

      redo: () =>
        set((s) => {
          const next = s.future.pop();
          if (!next) return;
          s.past.push(s.nodes);
          s.nodes = next;
          s.lastEdit = null;
          if (!s.nodes[s.zoomId]) s.zoomId = ROOT;
        }),

      startAi: async (id, action, conversation) => {
        const st = get();
        const node = st.nodes[id];
        if (!node || st.aiRunning[id]) return;
        if (inVault(st.nodes, id)) return; // Vault notes are never sent to AI
        const ctx = aiContextFor(st.nodes, id);

        const batch = uid();
        const controller = new AbortController();
        controllers[id] = controller;
        commit((s) => {
          const n = s.nodes[id];
          n.children.filter((c) => s.nodes[c]?.ghost).forEach((c) => removeSubtree(s.nodes, c));
          n.collapsed = false;
          s.aiRunning[id] = action;
          delete s.aiError[id];
          s.menu = null;
        });

        try {
          for await (const draft of runAi(action, ctx, get().aiVariant[id] ?? 0, controller.signal, conversation)) {
            set((s) => {
              if (s.nodes[id]) insertDraft(s.nodes, id, draft, batch, action);
            });
          }
        } catch (e) {
          if ((e as Error).name !== "AbortError") {
            console.error(e);
            set((s) => {
              s.aiError[id] = e instanceof AiError ? e.message : "The AI could not answer. Try again.";
            });
          }
        } finally {
          delete controllers[id];
          set((s) => {
            delete s.aiRunning[id];
          });
        }
      },

      cancelAi: (id) => controllers[id]?.abort(),

      dismissAiError: (id) =>
        set((s) => {
          delete s.aiError[id];
        }),

      acceptGhost: (id) => commit((s) => clearGhost(s.nodes, id)),

      discardGhost: (id) => commit((s) => removeSubtree(s.nodes, id)),

      acceptAll: (parentId) =>
        commit((s) => {
          s.nodes[parentId]?.children.forEach((c) => {
            if (s.nodes[c]?.ghost) clearGhost(s.nodes, c);
          });
        }),

      discardAll: (parentId) =>
        commit((s) => {
          const p = s.nodes[parentId];
          if (!p) return;
          [...p.children].forEach((c) => {
            if (s.nodes[c]?.ghost) removeSubtree(s.nodes, c);
          });
        }),

      hydrate: (nodes, hideCompleted) =>
        set((s) => {
          s.nodes = prepareTree(nodes);
          if (hideCompleted !== undefined) s.hideCompleted = hideCompleted;
          s.past = [];
          s.future = [];
          s.lastEdit = null;
          if (!s.nodes[s.zoomId]) s.zoomId = ROOT;
        }),

      applyRemote: (fn) =>
        set((s) => {
          fn(s.nodes);
          normalizeProjects(s.nodes);
          if (!s.nodes[s.zoomId]) s.zoomId = ROOT;
        }),

      retryAi: (parentId) => {
        const { nodes } = get();
        const ghost = nodes[parentId]?.children.map((c) => nodes[c]).find((c) => c?.ghost);
        if (!ghost?.ghost) return;
        const action = ghost.ghost.action;
        set((s) => {
          s.aiVariant[parentId] = (s.aiVariant[parentId] ?? 0) + 1;
        });
        void get().startAi(parentId, action);
      },
    };
  }),
);

// Persistence and sync live in sync/engine.ts.

// ───────────────────────── Calm view of the outline ─────────────────────────
//
// Heavy readers (sidebar counts, task lists, board, focus card) do not need
// every keystroke. useCalmNodes() follows structural changes (add, move,
// delete, done, dates, priority) at once, but picks up text-only edits only
// once typing pauses, so typing re-renders just the bullet being edited.

const CALM_TEXT_DELAY = 1500;
let calmNodes: Nodes = useStore.getState().nodes;
let calmTimer: ReturnType<typeof setTimeout> | undefined;
const calmListeners = new Set<() => void>();

/** True when b differs from a only in the text of one bullet below the top level. */
function textOnlyChange(a: Nodes, b: Nodes): boolean {
  let changed: string | null = null;
  const countA = Object.keys(a).length;
  let countB = 0;
  for (const k in b) {
    countB++;
    if (a[k] !== b[k]) {
      if (changed !== null) return false;
      changed = k;
    }
  }
  if (countA !== countB) return false;
  if (changed === null) return true;
  const x = a[changed];
  const y = b[changed];
  if (!x || !y || y.parentId === ROOT) return false; // trunk names show in the sidebar right away
  for (const f of new Set([...Object.keys(x), ...Object.keys(y)]) as Set<keyof OutlineNode>) {
    if (f !== "text" && x[f] !== y[f]) return false;
  }
  return true;
}

function publishCalm(nodes: Nodes) {
  clearTimeout(calmTimer);
  calmTimer = undefined;
  if (calmNodes === nodes) return;
  calmNodes = nodes;
  calmListeners.forEach((l) => l());
}

useStore.subscribe((s) => {
  if (s.nodes === calmNodes) return;
  if (textOnlyChange(calmNodes, s.nodes)) {
    clearTimeout(calmTimer);
    calmTimer = setTimeout(() => publishCalm(useStore.getState().nodes), CALM_TEXT_DELAY);
  } else {
    publishCalm(s.nodes);
  }
});

const subscribeCalm = (l: () => void) => {
  calmListeners.add(l);
  return () => calmListeners.delete(l);
};

export function useCalmNodes(): Nodes {
  return useSyncExternalStore(subscribeCalm, () => calmNodes);
}
