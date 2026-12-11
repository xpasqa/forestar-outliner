import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ancestors, useStore, useCalmNodes } from "../store";
import { diffDays, formatDue } from "../lib/dates";
import { ROOT, VAULT, type Nodes, type OutlineNode } from "../types";
import { Icon } from "./Icon";

const LIMIT = 60;

interface Query {
  terms: string[];
  filters: ((n: OutlineNode) => boolean)[];
}

/** Plain words match text; filters: !1 !2 !3 !4, is:todo, is:done, is:open, @today, @overdue. */
function parseQuery(raw: string): Query {
  const terms: string[] = [];
  const filters: Query["filters"] = [];
  for (const tok of raw.toLowerCase().split(/\s+/).filter(Boolean)) {
    const p = /^!([1-4])$/.exec(tok);
    if (p) filters.push((n) => n.priority === Number(p[1]));
    else if (tok === "is:todo") filters.push((n) => !!n.todo);
    else if (tok === "is:done") filters.push((n) => !!n.done);
    else if (tok === "is:open") filters.push((n) => !!n.todo && !n.done);
    else if (tok === "@today") filters.push((n) => !!n.due && diffDays(n.due) === 0);
    else if (tok === "@overdue") filters.push((n) => !n.done && !!n.due && diffDays(n.due) < 0);
    else terms.push(tok);
  }
  return { terms, filters };
}

function search(nodes: Nodes, q: Query): OutlineNode[] {
  if (!q.terms.length && !q.filters.length) return [];
  const out: OutlineNode[] = [];
  const walk = (id: string) => {
    for (const c of nodes[id]?.children ?? []) {
      if (out.length >= LIMIT) return;
      const n = nodes[c];
      if (!n || n.ghost || c === VAULT) continue; // never search inside the Vault
      const text = n.text.toLowerCase();
      if (q.terms.every((t) => text.includes(t)) && q.filters.every((f) => f(n))) out.push(n);
      walk(c);
    }
  };
  walk(ROOT);
  return out;
}

function highlight(text: string, terms: string[]): ReactNode {
  if (!terms.length) return text;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

export function SearchPalette() {
  const open = useStore((s) => s.searchOpen);
  const nodes = useCalmNodes();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => parseQuery(query), [query]);
  const results = useMemo(() => (open ? search(nodes, parsed) : []), [open, nodes, parsed]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector(".is-active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const close = () => useStore.getState().setSearchOpen(false);

  const go = (n: OutlineNode | undefined) => {
    if (!n) return;
    const st = useStore.getState();
    // Expand collapsed ancestors so the bullet is visible.
    ancestors(st.nodes, n.id).forEach((a) => a.collapsed && st.toggleCollapse(a.id, false));
    st.setSearchOpen(false);
    st.zoomTo(n.parentId ?? ROOT);
    st.requestFocus(n.id, "end");
  };

  return (
    <div className="palette-backdrop" onMouseDown={close}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <Icon name="search" size={16} />
          <input
            ref={inputRef}
            value={query}
            placeholder="Search bullets…"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                go(results[active]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
            }}
          />
          <kbd>esc</kbd>
        </div>

        <div className="palette-list" ref={listRef}>
          {!query.trim() && (
            <div className="palette-hint">
              Type to search. Filters: <code>!1</code> <code>is:open</code> <code>is:done</code> <code>@today</code> <code>@overdue</code>
            </div>
          )}
          {query.trim() && results.length === 0 && <div className="palette-hint">No results for “{query.trim()}”</div>}
          {results.map((n, i) => {
            const path = ancestors(nodes, n.id).filter((a) => a.id !== ROOT);
            const due = n.due ? formatDue(n.due) : null;
            return (
              <button
                key={n.id}
                className={`palette-item${i === active ? " is-active" : ""}${n.done ? " is-done" : ""}`}
                onMouseMove={() => i !== active && setActive(i)}
                onClick={() => go(n)}
              >
                <span className={`palette-mark${n.todo ? " is-todo" : ""}${n.done ? " is-checked" : ""}`}>
                  {n.todo ? <Icon name="check" size={10} /> : null}
                </span>
                <span className="palette-body">
                  <span className="palette-text">{highlight(n.text || "Untitled", parsed.terms)}</span>
                  {path.length > 0 && <span className="palette-path">{path.map((p) => p.text || "…").join(" / ")}</span>}
                </span>
                <span className="chips">
                  {n.priority && <span className={`chip prio p${n.priority}`}>P{n.priority}</span>}
                  {due && (
                    <span className={`chip due ${n.done ? "later" : due.tone}`}>
                      <span className="chip-inner">{due.label}</span>
                    </span>
                  )}
                </span>
              </button>
            );
          })}
          {results.length >= LIMIT && <div className="palette-hint">Showing first {LIMIT} results</div>}
        </div>
      </div>
    </div>
  );
}
