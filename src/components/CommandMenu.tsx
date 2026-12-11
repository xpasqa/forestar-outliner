import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../store";
import { resolveKeyword } from "../lib/dates";
import { openDatePicker } from "./Chips";
import { Icon } from "./Icon";

interface Item {
  key: string;
  group: "AI" | "Edit";
  label: string;
  hint?: string;
  icon: string;
  run: () => void;
  shortcut?: string;
}

export function CommandMenu() {
  const menu = useStore((s) => s.menu);
  const node = useStore((s) => (s.menu ? s.nodes[s.menu.id] : null));
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const items = useMemo<Item[]>(() => {
    if (!node) return [];
    const st = useStore.getState();
    const id = node.id;
    return [
      { key: "guide", group: "AI", icon: "compass", label: "Guide me", hint: "Suggest next steps", shortcut: "G", run: () => st.startAi(id, "guide") },
      { key: "breakdown", group: "AI", icon: "split", label: "Grow branches", hint: "Split into concrete subtasks", shortcut: "B", run: () => st.startAi(id, "breakdown") },
      { key: "explore", group: "AI", icon: "search", label: "Grow leaves", hint: "Questions, angles, risks", shortcut: "E", run: () => st.startAi(id, "explore") },
      node.todo
        ? { key: "untodo", group: "Edit", icon: "x", label: "Remove checkbox", run: () => st.patch(id, { todo: undefined, done: undefined }) }
        : { key: "todo", group: "Edit", icon: "check", label: "Make todo", hint: "# at start", run: () => st.patch(id, { todo: true }) },
      { key: "section", group: "Edit", icon: "section", label: node.section ? "Unmake branch" : "Make branch", hint: "Bold, shows how many leaves bloomed", run: () => st.toggleSection(id) },
      { key: "p1", group: "Edit", icon: "flag", label: "Priority P1", hint: "!1", run: () => st.patch(id, { priority: 1, todo: true }) },
      { key: "p2", group: "Edit", icon: "flag", label: "Priority P2", hint: "!2", run: () => st.patch(id, { priority: 2, todo: true }) },
      { key: "p3", group: "Edit", icon: "flag", label: "Priority P3", hint: "!3", run: () => st.patch(id, { priority: 3, todo: true }) },
      { key: "p4", group: "Edit", icon: "flag", label: "Priority P4", hint: "!4", run: () => st.patch(id, { priority: 4, todo: true }) },
      ...(
        [
          ["today", "Due today"],
          ["tom", "Due tomorrow"],
          ["weekend", "Due this weekend"],
          ["nextweek", "Due next Monday"],
          ["nextmonth", "Due next month"],
        ] as const
      ).map(([k, label]): Item => ({
        key: k,
        group: "Edit",
        icon: "calendar",
        label,
        hint: `@${k}`,
        run: () => st.patch(id, { due: resolveKeyword(k), todo: true }),
      })),
      { key: "pick", group: "Edit", icon: "calendar", label: "Pick a date…", run: () => setTimeout(() => openDatePicker(id), 0) },
    ];
  }, [node]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => (i.label + " " + (i.hint ?? "")).toLowerCase().includes(q));
  }, [items, query]);

  useEffect(() => {
    setQuery("");
    setActive(0);
  }, [menu?.id]);

  useEffect(() => setActive(0), [query]);

  // Keep the menu inside the viewport.
  useLayoutEffect(() => {
    if (!menu || !boxRef.current) return setPos(null);
    const r = boxRef.current.getBoundingClientRect();
    let top = menu.y;
    if (top + r.height > window.innerHeight - 12) top = Math.max(12, menu.y - r.height - 36);
    const left = Math.min(menu.x, window.innerWidth - r.width - 12);
    setPos({ left, top });
  }, [menu, filtered.length]);

  // Focus the input once visible (hidden elements cannot take focus).
  const visible = !!pos;
  useEffect(() => {
    if (visible) inputRef.current?.focus();
  }, [visible, menu?.id]);

  if (!menu || !node) return null;

  const close = (refocus = true) => {
    const id = menu.id;
    useStore.getState().closeMenu();
    if (refocus) useStore.getState().requestFocus(id, "end");
  };

  const run = (item: Item | undefined) => {
    if (!item) return;
    close(item.key !== "pick");
    item.run();
  };

  let lastGroup = "";

  return (
    <div className="menu-backdrop" onMouseDown={() => close()}>
      <div
        ref={boxRef}
        className="menu"
        style={{ left: pos?.left ?? menu.x, top: pos?.top ?? menu.y, visibility: pos ? "visible" : "hidden" }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="menu-target">
          <Icon name="sparkle" size={13} />
          <span>{node.text || "Empty bullet"}</span>
        </div>
        <input
          ref={inputRef}
          className="menu-search"
          placeholder="Search actions…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, filtered.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(filtered[active]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              close();
            } else if (!query && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
              const hit = items.find((i) => i.shortcut?.toLowerCase() === e.key.toLowerCase());
              if (hit) {
                e.preventDefault();
                run(hit);
              }
            }
          }}
        />
        <div className="menu-list">
          {filtered.length === 0 && <div className="menu-empty">No matching actions</div>}
          {filtered.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={item.key}>
                {header && <div className="menu-group">{header === "AI" ? "Ask AI" : "Edit bullet"}</div>}
                <button
                  className={`menu-item${i === active ? " is-active" : ""}${item.group === "AI" ? " is-ai" : ""}`}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => run(item)}
                >
                  <Icon name={item.icon} size={15} />
                  <span className="label">{item.label}</span>
                  {item.hint && <span className="hint">{item.hint}</span>}
                  {item.shortcut && !query && <kbd>{item.shortcut}</kbd>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
