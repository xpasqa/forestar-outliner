import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useStore } from "../store";
import { addDays, todayISO } from "../lib/dates";
import { isProject } from "../lib/project";
import { openDatePicker } from "./Chips";
import { Icon } from "./Icon";

/** The "•••" menu next to a bullet (Workflowy-style). */
export const useBulletMenu = create<{ id: string | null; x: number; y: number }>(() => ({ id: null, x: 0, y: 0 }));
export const openBulletMenu = (id: string, anchor: HTMLElement) => {
  const r = anchor.getBoundingClientRect();
  useBulletMenu.setState({ id, x: r.left, y: r.bottom + 6 });
};
const close = () => useBulletMenu.setState({ id: null });

const nextMonday = () => {
  const t = todayISO();
  const dow = new Date(t + "T00:00").getDay();
  return addDays(t, ((8 - dow) % 7) || 7);
};

interface Item {
  icon: string;
  label: string;
  hint?: string;
  danger?: boolean;
  run: () => void;
}

export function BulletMenu() {
  const { id, x, y } = useBulletMenu();
  const node = useStore((s) => (id ? s.nodes[id] : undefined));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Keep the menu on screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    setPos({
      left: Math.max(8, Math.min(x, innerWidth - w - 8)),
      top: y + h > innerHeight - 8 ? Math.max(8, y - h - 40) : y,
    });
  }, [x, y, id]);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [id]);

  if (!id || !node) return null;
  const st = useStore.getState();
  const trunk = isProject(node);
  const inside = (() => {
    let n = 0;
    const walk = (k: string) => st.nodes[k]?.children.forEach((c) => (n++, walk(c)));
    walk(id);
    return n;
  })();
  const due = (d: string | undefined) => () => st.patch(id, { due: d, todo: d ? true : node.todo });
  const act = (fn: () => void) => () => {
    fn();
    close();
  };

  const groups: Item[][] = [
    [
      ...(trunk
        ? []
        : [{ icon: "check", label: node.done ? "Mark as not bloomed" : "Bloom (complete)", hint: "⌘↵", run: () => st.toggleDone(id) }]),
      { icon: "zoom", label: "Zoom in", hint: "⌘]", run: () => st.zoomTo(id) },
    ],
    trunk
      ? []
      : [
          { icon: "sun", label: "Due today", run: due(todayISO()) },
          { icon: "calendar", label: "Due tomorrow", run: due(addDays(todayISO(), 1)) },
          { icon: "calendar", label: "Due next week", run: due(nextMonday()) },
          { icon: "calendar", label: "Pick a date…", run: () => setTimeout(() => openDatePicker(id), 0) },
          ...(node.due ? [{ icon: "x", label: "Remove date", run: due(undefined) }] : []),
        ],
    [
      { icon: "section", label: node.section ? "Unmake branch" : "Make branch", run: () => st.toggleSection(id) },
      { icon: "copy", label: "Duplicate", run: () => st.duplicate(id) },
      { icon: "clipboard", label: "Copy text", run: () => void navigator.clipboard?.writeText(node.text) },
    ],
    [
      {
        icon: "trash",
        label: inside ? `Delete (and ${inside} inside)` : "Delete",
        hint: "⌘Z to undo",
        danger: true,
        run: () => st.remove(id),
      },
    ],
  ].filter((g) => g.length);

  return (
    <div ref={ref} className="bullet-menu" role="menu" style={{ left: pos.left, top: pos.top }}>
      {groups.map((g, i) => (
        <div key={i} className="bullet-menu-group">
          {g.map((it) => (
            <button key={it.label} role="menuitem" className={`bullet-menu-item${it.danger ? " danger" : ""}`} onClick={act(it.run)}>
              <Icon name={it.icon} size={15} />
              <span>{it.label}</span>
              {it.hint && <kbd>{it.hint}</kbd>}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
