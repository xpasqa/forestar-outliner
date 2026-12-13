import { openGuide } from "./GuideChat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../store";
import { resolveKeyword } from "../lib/dates";
import { isProject, projectColor, TRUNK_COLORS } from "../lib/project";
import { openDatePicker } from "./Chips";
import { Icon } from "./Icon";

interface Item {
  key: string;
  group: "AI" | "Edit";
  label: string;
  hint?: string;
  icon: string;
  run?: () => void;
  shortcut?: string;
  /** Opens a submenu to the right instead of running. */
  children?: Item[];
  /** Shown next to a submenu row, e.g. the current priority. */
  value?: string;
  danger?: boolean;
  /** Draw a colour dot instead of the icon (trunk colours). */
  swatch?: string;
}

const GROUP_TITLE = { AI: "Ask AI", Edit: "Edit bullet" } as const;

export function CommandMenu() {
  const menu = useStore((s) => s.menu);
  const node = useStore((s) => (s.menu ? s.nodes[s.menu.id] : null));
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [sub, setSub] = useState<{ key: string; active: number; left: number; top: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const items = useMemo<Item[]>(() => {
    if (!node) return [];
    const st = useStore.getState();
    const id = node.id;
    const trunk = isProject(node);
    const list: Item[] = [
      { key: "guide", group: "AI", icon: "compass", label: "Guide me", hint: "Suggest next steps", shortcut: "G", run: () => (st.closeMenu?.(), openGuide(id)) },
      { key: "breakdown", group: "AI", icon: "split", label: "Grow branches", hint: "Split into concrete subtasks", shortcut: "B", run: () => st.startAi(id, "breakdown") },
      { key: "explore", group: "AI", icon: "search", label: "Grow leaves", hint: "Questions, angles, risks", shortcut: "E", run: () => st.startAi(id, "explore") },
    ];
    if (!trunk) {
      list.push(
        node.todo
          ? { key: "untodo", group: "Edit", icon: "x", label: "Remove checkbox", run: () => st.patch(id, { todo: undefined, done: undefined }) }
          : { key: "todo", group: "Edit", icon: "check", label: "Make todo", hint: "# at start", run: () => st.patch(id, { todo: true }) },
      );
    }
    if (trunk) {
      list.push({
        key: "color",
        group: "Edit",
        icon: "section",
        swatch: projectColor(id, node.color),
        label: "Color",
        value: node.color ? node.color[0].toUpperCase() + node.color.slice(1) : "Auto",
        children: [
          ...Object.keys(TRUNK_COLORS).map((c): Item => ({
            key: `color-${c}`,
            group: "Edit",
            icon: "section",
            swatch: TRUNK_COLORS[c],
            label: c[0].toUpperCase() + c.slice(1),
            hint: node.color === c ? "current" : undefined,
            run: () => st.patch(id, { color: c }),
          })),
          ...(node.color
            ? [{ key: "color-auto", group: "Edit" as const, icon: "x", label: "Automatic", run: () => st.patch(id, { color: undefined }) }]
            : []),
        ],
      });
    }
    list.push({ key: "section", group: "Edit", icon: "section", label: node.section ? "Unmake branch" : "Make branch", hint: "Shows how many leaves bloomed", run: () => st.toggleSection(id) });
    if (!trunk) {
      list.push(
        {
          key: "priority",
          group: "Edit",
          icon: "flag",
          label: "Priority",
          value: node.priority ? `P${node.priority}` : undefined,
          children: [
            ...([1, 2, 3, 4] as const).map((p): Item => ({
              key: `p${p}`,
              group: "Edit",
              icon: "flag",
              label: `Priority P${p}`,
              hint: `!${p}`,
              run: () => st.patch(id, { priority: p, todo: true }),
            })),
            ...(node.priority ? [{ key: "p0", group: "Edit" as const, icon: "x", label: "No priority", run: () => st.patch(id, { priority: undefined }) }] : []),
          ],
        },
        {
          key: "due",
          group: "Edit",
          icon: "calendar",
          label: "Due date",
          value: node.due ? "Set" : undefined,
          children: [
            ...(
              [
                ["today", "Today"],
                ["tom", "Tomorrow"],
                ["weekend", "This weekend"],
                ["nextweek", "Next Monday"],
                ["nextmonth", "Next month"],
              ] as const
            ).map(([k, label]): Item => ({
              key: k,
              group: "Edit",
              icon: "calendar",
              label: `Due ${label.toLowerCase()}`,
              hint: `@${k}`,
              run: () => st.patch(id, { due: resolveKeyword(k), todo: true }),
            })),
            { key: "pick", group: "Edit", icon: "calendar", label: "Pick a date…", run: () => setTimeout(() => openDatePicker(id), 0) },
            ...(node.due ? [{ key: "nodue", group: "Edit" as const, icon: "x", label: "Remove date", run: () => st.patch(id, { due: undefined }) }] : []),
          ],
        },
      );
    }
    // Count everything inside, so Delete says what it will remove.
    let inside = 0;
    const walk = (k: string) => st.nodes[k]?.children.forEach((c) => (inside++, walk(c)));
    walk(id);
    list.push(
      { key: "duplicate", group: "Edit", icon: "copy", label: "Duplicate", hint: inside ? `with ${inside} inside` : undefined, run: () => st.duplicate(id) },
      { key: "delete", group: "Edit", icon: "trash", label: "Delete", hint: inside ? `and ${inside} inside · ⌘Z to undo` : "⌘Z to undo", danger: true, run: () => st.remove(id) },
    );
    return list;
  }, [node]);

  // Searching looks inside submenus too, so "p1" or "tomorrow" works straight away.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items
      .flatMap((i) => i.children ?? [i])
      .filter((i) => (i.label + " " + (i.hint ?? "")).toLowerCase().includes(q));
  }, [items, query]);

  const subItems = sub ? (filtered.find((i) => i.key === sub.key)?.children ?? []) : [];

  useEffect(() => {
    setQuery("");
    setActive(0);
    setSub(null);
  }, [menu?.id]);

  useEffect(() => {
    setActive(0);
    setSub(null);
  }, [query]);

  // Keep the menu inside the viewport.
  useLayoutEffect(() => {
    if (!menu || !boxRef.current) return setPos(null);
    const r = boxRef.current.getBoundingClientRect();
    let top = menu.y;
    if (top + r.height > window.innerHeight - 12) top = Math.max(12, menu.y - r.height - 36);
    const left = Math.min(menu.x, window.innerWidth - r.width - 12);
    setPos({ left, top });
  }, [menu, filtered.length]);

  // Keep the submenu inside the viewport too (flip left if there is no room on the right).
  useLayoutEffect(() => {
    const el = subRef.current;
    if (!sub || !el) return;
    const r = el.getBoundingClientRect();
    let { left, top } = sub;
    if (left + r.width > innerWidth - 8) left = (boxRef.current?.getBoundingClientRect().left ?? left) - r.width - 6;
    if (top + r.height > innerHeight - 8) top = innerHeight - r.height - 8;
    if (left !== sub.left || top !== sub.top) setSub({ ...sub, left, top });
  }, [sub]);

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

  const openSub = (item: Item, subActive = -1) => {
    const el = itemRefs.current[item.key];
    const box = boxRef.current?.getBoundingClientRect();
    if (!el || !box) return;
    const r = el.getBoundingClientRect();
    setSub({ key: item.key, active: subActive, left: box.right + 6, top: r.top - 5 });
  };

  const run = (item: Item | undefined) => {
    if (!item) return;
    if (item.children) {
      openSub(item, 0);
      return;
    }
    close(item.key !== "pick");
    item.run?.();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const current = filtered[active];
    if (sub && sub.active >= 0) {
      // Keyboard is inside the submenu.
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSub({ ...sub, active: Math.min(sub.active + 1, subItems.length - 1) });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSub({ ...sub, active: Math.max(sub.active - 1, 0) });
      } else if (e.key === "ArrowLeft" || e.key === "Escape") {
        e.preventDefault();
        setSub(null);
      } else if (e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        run(subItems[sub.active]);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSub(null);
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSub(null);
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "ArrowRight" && current?.children) {
      e.preventDefault();
      openSub(current, 0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(current);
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
          onKeyDown={onKeyDown}
        />
        <div className="menu-list" onScroll={() => setSub(null)}>
          {filtered.length === 0 && <div className="menu-empty">No matching actions</div>}
          {filtered.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            const isOpen = sub?.key === item.key;
            return (
              <div key={item.key}>
                {header && <div className="menu-group">{GROUP_TITLE[header]}</div>}
                <button
                  ref={(el) => {
                    itemRefs.current[item.key] = el;
                  }}
                  className={`menu-item${i === active || isOpen ? " is-active" : ""}${item.group === "AI" ? " is-ai" : ""}${item.danger ? " is-danger" : ""}`}
                  onMouseMove={() => {
                    if (i !== active) setActive(i);
                    if (item.children && !isOpen) openSub(item);
                    else if (!item.children && sub) setSub(null);
                  }}
                  onClick={() => run(item)}
                >
                  {item.swatch ? <i className="menu-swatch" style={{ background: item.swatch }} /> : <Icon name={item.icon} size={15} />}
                  <span className="label">{item.label}</span>
                  {item.hint && <span className="hint">{item.hint}</span>}
                  {item.value && <span className="menu-value">{item.value}</span>}
                  {item.children ? <span className="menu-more"><Icon name="chevron" size={10} /></span> : item.shortcut && !query && <kbd>{item.shortcut}</kbd>}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {sub && subItems.length > 0 && (
        <div
          ref={subRef}
          className="menu submenu"
          style={{ left: sub.left, top: sub.top }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="menu-list">
            {subItems.map((item, i) => (
              <button
                key={item.key}
                className={`menu-item${i === sub.active ? " is-active" : ""}`}
                onMouseMove={() => i !== sub.active && setSub({ ...sub, active: i })}
                onClick={() => run(item)}
              >
                {item.swatch ? <i className="menu-swatch" style={{ background: item.swatch }} /> : <Icon name={item.icon} size={15} />}
                <span className="label">{item.label}</span>
                {item.hint && <span className="hint">{item.hint}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
