/**
 * The Home assistant proposes todos with lines like
 *   ACTION: {"type":"add_todos","trunk":"Kampus","items":[{"text":"…","due":"2026-12-18","priority":1}]}
 * Those lines are cut out of the reply and shown as cards the user can Add.
 */
import type { Priority } from "../types";

export interface ProposedTodo {
  text: string;
  due?: string;
  priority?: Priority;
}

export interface AddTodosAction {
  type: "add_todos";
  trunk: string;
  items: ProposedTodo[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Split a reply into the text to show and the actions it proposes. */
export function parseReply(raw: string): { text: string; actions: AddTodosAction[] } {
  const actions: AddTodosAction[] = [];
  const kept: string[] = [];
  for (const line of raw.split("\n")) {
    const m = /^\s*ACTION:\s*(\{.*\})\s*$/.exec(line);
    if (!m) {
      // While streaming, hide a half-written ACTION line too.
      if (!/^\s*ACTION:/.test(line)) kept.push(line);
      continue;
    }
    const a = toAction(m[1]);
    if (a) actions.push(a);
  }
  return { text: kept.join("\n").trim(), actions };
}

function toAction(json: string): AddTodosAction | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  const o = v as { type?: unknown; trunk?: unknown; items?: unknown };
  if (o?.type !== "add_todos" || !Array.isArray(o.items)) return null;
  const items: ProposedTodo[] = [];
  for (const it of o.items.slice(0, 10)) {
    const t = it as { text?: unknown; due?: unknown; priority?: unknown };
    const text = typeof t.text === "string" ? t.text.trim().slice(0, 200) : "";
    if (!text) continue;
    const item: ProposedTodo = { text };
    if (typeof t.due === "string" && DATE.test(t.due)) item.due = t.due;
    if (typeof t.priority === "number" && t.priority >= 1 && t.priority <= 4) item.priority = t.priority as Priority;
    items.push(item);
  }
  if (!items.length) return null;
  const trunk = typeof o.trunk === "string" && o.trunk.trim() ? o.trunk.trim().slice(0, 80) : "Seeds";
  return { type: "add_todos", trunk, items };
}
