import { describe, expect, it } from "vitest";
import { keyBetween, spreadKeys } from "./fractional";
import { applyServer, diff, type Mirror, type ServerNode } from "./model";
import { ROOT, type Nodes, type OutlineNode } from "../types";

function tree(spec: Record<string, string[]>, extra: Record<string, Partial<OutlineNode>> = {}): Nodes {
  const nodes: Nodes = {};
  const parentOf: Record<string, string> = {};
  for (const [p, kids] of Object.entries(spec)) for (const k of kids) parentOf[k] = p;
  const ids = new Set([ROOT, ...Object.keys(spec), ...Object.keys(parentOf)]);
  for (const id of ids) {
    nodes[id] = { id, text: id, parentId: id === ROOT ? null : parentOf[id], children: spec[id] ?? [], createdAt: 0, ...extra[id] };
  }
  return nodes;
}

const row = (id: string, parent: string, sort: string, more: Partial<ServerNode> = {}): ServerNode => ({
  id, parent, sort, text: id, todo: false, done: false, doing: false, priority: null, due: null,
  section: false, collapsed: false, doneOn: null, logged: false, color: null, deleted: false, rev: 1, updatedAt: "2026-12-11T00:00:00Z", ...more,
});

const order = (nodes: Nodes, p: string) => nodes[p].children;
const noPending = { isPending: () => false };

describe("fractional keys", () => {
  it("orders between, before and after", () => {
    const a = keyBetween("", null);
    const b = keyBetween(a, null);
    const mid = keyBetween(a, b);
    const first = keyBetween("", a);
    expect([first, a, mid, b]).toEqual([first, a, mid, b].slice().sort());
  });

  it("stays ordered under many inserts at the same spot", () => {
    let lo = keyBetween("", null);
    const hi = keyBetween(lo, null);
    const keys = [lo, hi];
    for (let i = 0; i < 200; i++) {
      lo = keyBetween(lo, hi);
      keys.push(lo);
    }
    const sorted = keys.slice().sort();
    expect(new Set(keys).size).toBe(keys.length);
    expect(sorted[0]).toBe(keys[0]);
    expect(sorted[sorted.length - 1]).toBe(hi);
  });

  it("spreads keys evenly, in order, never ending in 0", () => {
    const keys = spreadKeys(500);
    expect(keys).toEqual(keys.slice().sort());
    expect(new Set(keys).size).toBe(500);
    expect(keys.every((k) => !k.endsWith("0"))).toBe(true);
  });
});

describe("diff", () => {
  it("creates parents before children with ordered keys", () => {
    const nodes = tree({ [ROOT]: ["p"], p: ["a", "b"] }, { a: { todo: true, priority: 1 } });
    const mirror: Mirror = {};
    const changes = diff(nodes, mirror);
    expect(changes.map((c) => c.id)).toEqual(["p", "a", "b"]);
    const pa = changes[1].set.position as { parent: string; sort: string };
    const pb = changes[2].set.position as { parent: string; sort: string };
    expect(pa.parent).toBe("p");
    expect(pa.sort < pb.sort).toBe(true);
    expect(changes[1].set).toMatchObject({ todo: true, priority: 1, text: "a" });
    expect(diff(nodes, mirror)).toEqual([]); // nothing left once mirrored
  });

  it("sends only the changed field", () => {
    const nodes = tree({ [ROOT]: ["p"] });
    const mirror: Mirror = {};
    diff(nodes, mirror);
    nodes.p = { ...nodes.p, text: "renamed", done: true };
    expect(diff(nodes, mirror)).toEqual([{ id: "p", set: { text: "renamed", done: true } }]);
  });

  it("re-keys only the moved node", () => {
    const nodes = tree({ [ROOT]: ["a", "b", "c"] });
    const mirror: Mirror = {};
    diff(nodes, mirror);
    nodes[ROOT] = { ...nodes[ROOT], children: ["c", "a", "b"] };
    const changes = diff(nodes, mirror);
    expect(changes.map((c) => c.id)).toEqual(["c"]);
    expect(mirror.c.sort < mirror.a.sort).toBe(true);
  });

  it("records moves to another parent and deletes", () => {
    const nodes = tree({ [ROOT]: ["a", "b"], a: ["x"] });
    const mirror: Mirror = {};
    diff(nodes, mirror);
    nodes.a = { ...nodes.a, children: [] };
    nodes.b = { ...nodes.b, children: ["x"] };
    nodes.x = { ...nodes.x, parentId: "b" };
    delete nodes.a;
    nodes[ROOT] = { ...nodes[ROOT], children: ["b"] };
    const changes = diff(nodes, mirror);
    expect(changes.find((c) => c.id === "x")?.set.position).toMatchObject({ parent: "b" });
    expect(changes[changes.length - 1]).toEqual({ id: "a", set: { deleted: true } });
  });

  it("ignores AI drafts until accepted", () => {
    const nodes = tree({ [ROOT]: ["p"], p: ["g"] }, { g: { ghost: { batch: "1", action: "guide" } } });
    const mirror: Mirror = {};
    expect(diff(nodes, mirror).map((c) => c.id)).toEqual(["p"]);
    nodes.g = { ...nodes.g, ghost: undefined };
    expect(diff(nodes, mirror).map((c) => c.id)).toEqual(["g"]);
  });
});

describe("applyServer", () => {
  it("builds the tree from rows in any order", () => {
    const nodes = tree({});
    const mirror: Mirror = {};
    applyServer(nodes, mirror, [row("b", "p", "b"), row("a", "p", "a"), row("p", ROOT, "V", { todo: true })], noPending);
    expect(order(nodes, ROOT)).toEqual(["p"]);
    expect(order(nodes, "p")).toEqual(["a", "b"]);
    expect(nodes.p.todo).toBe(true);
    expect(diff(nodes, mirror)).toEqual([]); // no echo back to the server
  });

  it("keeps local unacknowledged edits", () => {
    const nodes = tree({ [ROOT]: ["p"] });
    const mirror: Mirror = {};
    diff(nodes, mirror);
    nodes.p = { ...nodes.p, text: "typing…" };
    diff(nodes, mirror);
    applyServer(nodes, mirror, [row("p", ROOT, mirror.p.sort, { text: "old", done: true })], {
      isPending: (id, f) => id === "p" && f === "text",
    });
    expect(nodes.p.text).toBe("typing…");
    expect(nodes.p.done).toBe(true);
  });

  it("rescues children of a remotely deleted parent", () => {
    const nodes = tree({ [ROOT]: ["p"], p: ["kid"] });
    const mirror: Mirror = {};
    diff(nodes, mirror);
    applyServer(nodes, mirror, [row("p", ROOT, mirror.p.sort, { deleted: true })], noPending);
    expect(nodes.p).toBeUndefined();
    expect(nodes.kid.parentId).toBe(ROOT);
    expect(order(nodes, ROOT)).toEqual(["kid"]);
  });

  it("converges two devices editing different fields", () => {
    // Device A and B start from the same synced tree.
    const a = tree({ [ROOT]: ["t"] });
    const ma: Mirror = {};
    diff(a, ma);
    const server = row("t", ROOT, ma.t.sort);

    a.t = { ...a.t, done: true };
    const fromA = diff(a, ma)[0].set;
    const b = tree({ [ROOT]: ["t"] });
    const mb: Mirror = {};
    diff(b, mb);
    b.t = { ...b.t, text: "renamed on B" };
    const fromB = diff(b, mb)[0].set;

    const merged = { ...server, ...fromA, ...fromB } as ServerNode;
    applyServer(a, ma, [merged], noPending);
    applyServer(b, mb, [merged], noPending);
    expect(a.t).toMatchObject({ text: "renamed on B", done: true });
    expect(b.t).toMatchObject({ text: "renamed on B", done: true });
  });
});
