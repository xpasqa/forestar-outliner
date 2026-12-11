import { describe, expect, it } from "vitest";
import { readyToLog } from "../store";
import { diff, fieldsOf, type Mirror } from "../sync/model";
import { ROOT, type Nodes, type OutlineNode } from "../types";

const node = (id: string, parentId: string, children: string[] = [], more: Partial<OutlineNode> = {}): OutlineNode => ({
  id, text: id, parentId, children, createdAt: 0, ...more,
});

describe("logbook", () => {
  it("readyToLog takes completed todos still in the outline, skipping logged subtrees", () => {
    const nodes: Nodes = {
      [ROOT]: node(ROOT, "", ["trunk"]),
      trunk: node("trunk", ROOT, ["a", "b", "c", "old"], { section: true }),
      a: node("a", "trunk", [], { todo: true, done: true }),
      b: node("b", "trunk", [], { todo: true }),
      c: node("c", "trunk", [], { done: true }), // done but not a todo
      old: node("old", "trunk", ["oldKid"], { todo: true, done: true, logged: true }),
      oldKid: node("oldKid", "old", [], { todo: true, done: true }),
    };
    nodes[ROOT].parentId = null;
    expect(readyToLog(nodes)).toEqual(["a"]);
  });

  it("an old sync mirror without doneOn/logged does not resend every node", () => {
    const nodes: Nodes = {
      [ROOT]: { ...node(ROOT, "", ["x"]), parentId: null },
      x: node("x", ROOT, [], { todo: true }),
    };
    const { doneOn: _d, logged: _l, ...oldFields } = fieldsOf(nodes.x);
    const mirror = { x: { ...oldFields, parent: ROOT, sort: "a0" } } as unknown as Mirror;
    expect(diff(nodes, mirror)).toEqual([]);
  });

  it("doneOn and logged are synced when they change", () => {
    const nodes: Nodes = {
      [ROOT]: { ...node(ROOT, "", ["x"]), parentId: null },
      x: node("x", ROOT, [], { todo: true }),
    };
    const mirror: Mirror = { x: { ...fieldsOf(nodes.x), parent: ROOT, sort: "a0" } };
    nodes.x = { ...nodes.x, done: true, doneOn: "2026-12-11", logged: true };
    expect(diff(nodes, mirror)).toEqual([{ id: "x", set: { done: true, doneOn: "2026-12-11", logged: true } }]);
  });
});
