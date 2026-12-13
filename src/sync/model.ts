/**
 * Pure sync model: no network, no storage. Easy to unit-test.
 *
 * The UI keeps its tree as `children` arrays. The server stores each node's
 * position as (parent, sort key). The "mirror" is this device's record of what
 * the server has (or will have once queued ops land). Diffing the store against
 * the mirror yields ops; applying server rows updates both.
 */
import { ROOT, type Nodes, type OutlineNode, type Priority } from "../types";
import { MAX_KEY_LEN, keyBetween, spreadKeys } from "./fractional";

export const FIELDS = ["text", "todo", "done", "doing", "priority", "due", "section", "collapsed", "doneOn", "logged", "color"] as const;
export type Field = (typeof FIELDS)[number] | "position";

export interface Synced {
  text: string;
  todo: boolean;
  done: boolean;
  doing: boolean;
  priority: number | null;
  due: string | null;
  section: boolean;
  collapsed: boolean;
  doneOn: string | null;
  logged: boolean;
  color: string | null;
  parent: string;
  sort: string;
}

export type Mirror = Record<string, Synced>;

/** A node row as the server returns it. */
export interface ServerNode {
  id: string;
  parent: string;
  sort: string;
  text: string;
  todo: boolean;
  done: boolean;
  doing: boolean;
  priority: number | null;
  due: string | null;
  section: boolean;
  collapsed: boolean;
  doneOn: string | null;
  logged: boolean;
  color: string | null;
  deleted: boolean;
  rev: number;
  updatedAt: string;
}

export interface Change {
  id: string;
  set: Partial<Record<Field | "deleted", unknown>>;
}

/** Empty value of each field (what a missing mirror entry means). */
const EMPTY: Record<(typeof FIELDS)[number], unknown> = {
  text: "", todo: false, done: false, doing: false, priority: null, due: null,
  section: false, collapsed: false, doneOn: null, logged: false, color: null,
};

const isSyncable = (n: OutlineNode | undefined): n is OutlineNode => !!n && n.id !== ROOT && !n.ghost;

export function fieldsOf(n: OutlineNode): Omit<Synced, "parent" | "sort"> {
  return {
    text: n.text,
    todo: !!n.todo,
    done: !!n.done,
    doing: !!n.doing,
    priority: n.priority ?? null,
    due: n.due ?? null,
    section: !!n.section,
    collapsed: !!n.collapsed,
    doneOn: n.doneOn ?? null,
    logged: !!n.logged,
    color: n.color ?? null,
  };
}

/**
 * Compare the store with the mirror and return the changes to send, parents
 * before children and deletes last. Updates `mirror` in place to match.
 */
export function diff(nodes: Nodes, mirror: Mirror): Change[] {
  const changes = new Map<string, Change["set"]>();
  const touch = (id: string) => {
    let s = changes.get(id);
    if (!s) changes.set(id, (s = {}));
    return s;
  };
  const pos: Record<string, { parent: string; sort: string }> = {};
  const order: string[] = [];

  // Walk the tree parents-first, fixing sibling keys as we go.
  const visit = (parentId: string) => {
    const kids = (nodes[parentId]?.children ?? []).filter((c) => isSyncable(nodes[c]));
    assignKeys(parentId, kids, mirror, pos);
    for (const c of kids) {
      order.push(c);
      visit(c);
    }
  };
  visit(ROOT);

  for (const id of order) {
    const n = nodes[id];
    const f = fieldsOf(n);
    const m = mirror[id];
    const p = pos[id];
    if (!m) {
      // New node: send everything. p is always set for unseen nodes.
      Object.assign(touch(id), f, { position: p });
      mirror[id] = { ...f, ...p };
      continue;
    }
    for (const k of FIELDS) {
      // Mirrors saved before a field existed lack it: treat missing as its empty value.
      if (f[k] !== (m[k] ?? EMPTY[k])) {
        touch(id)[k] = f[k];
        (m as unknown as Record<string, unknown>)[k] = f[k];
      }
    }
    if (p) {
      touch(id).position = p;
      m.parent = p.parent;
      m.sort = p.sort;
    }
  }

  // Anything synced that is no longer in the tree was deleted here.
  const reachable = new Set(order);
  for (const id of Object.keys(mirror)) {
    if (!reachable.has(id)) {
      touch(id).deleted = true;
      delete mirror[id];
    }
  }

  return [...changes].map(([id, set]) => ({ id, set }));
}

/**
 * Give each child a sort key consistent with its position in `kids`, keeping
 * existing keys where they are still in order. New or moved keys go to `pos`.
 */
function assignKeys(parent: string, kids: string[], mirror: Mirror, pos: Record<string, { parent: string; sort: string }>) {
  const current = (id: string) => {
    const m = mirror[id];
    return m && m.parent === parent ? m.sort : null;
  };
  const assigned: string[] = [];
  let prev = "";
  let tooLong = false;

  for (let i = 0; i < kids.length; i++) {
    const k = current(kids[i]);
    // The nearest later sibling that is already in order after prev.
    let next: string | null = null;
    for (let j = i + 1; j < kids.length; j++) {
      const kj = current(kids[j]);
      if (kj !== null && kj > prev) {
        next = kj;
        break;
      }
    }
    if (k !== null && k > prev && (next === null || k < next)) {
      assigned.push(k);
      prev = k;
      continue;
    }
    const key = keyBetween(prev, next);
    if (key.length > MAX_KEY_LEN) tooLong = true;
    pos[kids[i]] = { parent, sort: key };
    assigned.push(key);
    prev = key;
  }

  if (tooLong) {
    // Keys grew too long after many inserts in one spot: re-space the list.
    const fresh = spreadKeys(kids.length);
    kids.forEach((id, i) => {
      pos[id] = { parent, sort: fresh[i] };
    });
  }
}

export interface ApplyOptions {
  /** True when a field of a node has a local change not yet acknowledged. */
  isPending: (id: string, field: Field) => boolean;
  now?: () => number;
}

/**
 * Apply server rows to the store tree (`nodes` may be an immer draft) and the
 * mirror. Local unacknowledged edits win until the server confirms them.
 */
export function applyServer(nodes: Nodes, mirror: Mirror, rows: ServerNode[], opts: ApplyOptions): void {
  const touchedParents = new Set<string>();

  for (const r of rows) {
    if (r.id === ROOT) continue;
    const existing = nodes[r.id];

    if (r.deleted) {
      // A delete wins over local edits to the same bullet (the server keeps it
      // deleted too). Surviving local children are rescued as orphans below.
      delete mirror[r.id];
      if (existing) {
        if (existing.parentId) touchedParents.add(existing.parentId);
        delete nodes[r.id];
      }
      continue;
    }

    const m: Synced = mirror[r.id] ?? {
      text: "", todo: false, done: false, doing: false, priority: null, due: null,
      section: false, collapsed: false, doneOn: null, logged: false, color: null, parent: r.parent, sort: r.sort,
    };
    const n: OutlineNode = existing ?? {
      id: r.id,
      text: "",
      parentId: r.parent,
      children: [],
      createdAt: Date.parse(r.updatedAt) || (opts.now ?? Date.now)(),
    };
    if (!existing) {
      nodes[r.id] = n;
      touchedParents.add(r.parent);
    }

    for (const k of FIELDS) {
      if (opts.isPending(r.id, k)) continue;
      (m as unknown as Record<string, unknown>)[k] = r[k];
      setStoreField(n, k, r[k]);
    }
    if (!opts.isPending(r.id, "position")) {
      if (n.parentId !== r.parent) {
        if (n.parentId) touchedParents.add(n.parentId);
        touchedParents.add(r.parent);
        n.parentId = r.parent;
      } else if (m.sort !== r.sort) {
        touchedParents.add(r.parent);
      }
      m.parent = r.parent;
      m.sort = r.sort;
    }
    mirror[r.id] = m;
  }

  if (!touchedParents.size) return;

  // Orphans (parent deleted or not synced here) go to the top level so nothing
  // disappears; the next diff records that move on the server.
  for (const n of Object.values(nodes)) {
    if (n.id !== ROOT && n.parentId && !nodes[n.parentId]) {
      n.parentId = ROOT;
      touchedParents.add(ROOT);
    }
  }

  // Rebuild children arrays of affected parents, ordered by sort key. Nodes
  // without a key yet (local drafts, AI ghosts) keep their relative order at the end.
  const byParent = new Map<string, string[]>();
  for (const p of touchedParents) if (nodes[p]) byParent.set(p, []);
  for (const n of Object.values(nodes)) {
    if (n.parentId && byParent.has(n.parentId)) byParent.get(n.parentId)!.push(n.id);
  }
  for (const [p, ids] of byParent) {
    const before = nodes[p].children;
    const rank = new Map(before.map((id, i) => [id, i]));
    const key = (id: string) => {
      const m = mirror[id];
      return m && m.parent === p ? m.sort : null;
    };
    ids.sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      if (ka !== null && kb !== null) return ka < kb ? -1 : ka > kb ? 1 : 0;
      if (ka !== null) return -1;
      if (kb !== null) return 1;
      return (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9);
    });
    nodes[p].children = ids;
  }
}

function setStoreField(n: OutlineNode, k: (typeof FIELDS)[number], v: unknown) {
  switch (k) {
    case "text":
      n.text = String(v ?? "");
      return;
    case "priority":
      if (v == null) delete n.priority;
      else n.priority = v as Priority;
      return;
    case "due":
    case "doneOn":
    case "color":
      if (v == null) delete n[k];
      else n[k] = v as string;
      return;
    default:
      if (v) n[k] = true;
      else delete n[k];
  }
}
