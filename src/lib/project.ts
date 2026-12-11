import { ROOT, VAULT, type Nodes, type OutlineNode } from "../types";

/**
 * A project is a first-level bullet (a direct child of ROOT). Everything nested
 * under it, at any depth, belongs to that project automatically. Membership is
 * derived from the tree, never stored, so moving a bullet re-homes it for free.
 */

/** The Seeds trunk, where newly planted ideas land ("Inbox" in older data). */
export function findInbox(nodes: Nodes): OutlineNode | null {
  for (const id of nodes[ROOT]?.children ?? []) {
    const n = nodes[id];
    if (n && !n.ghost && SEED_NAMES.includes(n.text.trim().toLowerCase())) return n;
  }
  return null;
}

export const SEED_NAMES = ["seeds", "inbox"];

/** Rename an older "Inbox" trunk to "Seeds" (once, when the tree loads). */
export function renameInboxToSeeds(nodes: Nodes): void {
  for (const id of nodes[ROOT]?.children ?? []) {
    const n = nodes[id];
    if (n && n.text.trim() === "Inbox") n.text = "Seeds";
  }
}

export const isProject = (n: OutlineNode | undefined): boolean => !!n && n.parentId === ROOT;

/** The project (first-level ancestor) that contains `id`; the node itself if it is one. */
export function projectOf(nodes: Nodes, id: string): OutlineNode | null {
  let n = nodes[id];
  while (n && n.parentId && n.parentId !== ROOT) n = nodes[n.parentId];
  return n && n.parentId === ROOT ? n : null;
}

/** Task counts across all descendants of a project (ghosts excluded). */
export function projectStats(nodes: Nodes, id: string): { total: number; done: number } {
  let total = 0;
  let done = 0;
  const walk = (pid: string) => {
    for (const c of nodes[pid]?.children ?? []) {
      const n = nodes[c];
      if (!n || n.ghost || n.logged) continue;
      if (n.todo) {
        total++;
        if (n.done) done++;
      }
      walk(c);
    }
  };
  walk(id);
  return { total, done };
}

const PALETTE = ["#5b4bf0", "#0f9d8a", "#e0793a", "#d6457b", "#3b82c4", "#8a9a2b", "#9b5de5"];

/** Stable accent color per project, so its tasks are recognizable at a glance. */
export function projectColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/**
 * Enforce project invariants: first-level bullets are projects, not tasks.
 * Mutates `nodes` (use inside an immer draft or on freshly loaded data).
 */
export function normalizeProjects(nodes: Nodes): void {
  for (const id of nodes[ROOT]?.children ?? []) {
    const n = nodes[id];
    if (!n) continue;
    delete n.todo;
    delete n.done;
  }
}

/**
 * One-time migration for data saved before projects existed: any first-level
 * task is moved into an "Inbox" project instead of being silently demoted.
 */
export function migrateTopLevelTasks(nodes: Nodes, makeId: () => string): void {
  const root = nodes[ROOT];
  if (!root) return;
  const loose = root.children.filter((id) => nodes[id]?.todo);
  if (!loose.length) return;

  let inbox = root.children.map((id) => nodes[id]).find((n) => n && !n.todo && SEED_NAMES.includes(n.text.trim().toLowerCase()));
  if (!inbox) {
    const id = makeId();
    inbox = { id, text: "Seeds", parentId: ROOT, children: [], section: true, createdAt: Date.now() };
    nodes[id] = inbox;
    root.children.unshift(id);
  }
  for (const id of loose) {
    root.children.splice(root.children.indexOf(id), 1);
    nodes[id].parentId = inbox.id;
    inbox.children.push(id);
  }
}

/** Is this bullet the Vault or inside it? */
export function inVault(nodes: Nodes, id: string | null | undefined): boolean {
  for (let n = id ? nodes[id] : undefined; n; n = n.parentId ? nodes[n.parentId] : undefined) {
    if (n.id === VAULT) return true;
    if (n.parentId === ROOT || n.id === ROOT) return false;
  }
  return false;
}

