import { useMemo, useState } from "react";
import { ancestors, useStore, useCalmNodes } from "../store";
import { addDays, diffDays, formatDay, formatDue, todayISO, weekStart } from "../lib/dates";
import { ROOT, VAULT, type Nodes, type OutlineNode, type View } from "../types";
import { projectColor, projectOf } from "../lib/project";
import { Icon } from "./Icon";
import { MenuButton } from "./Drawer";
import { NodeItem } from "./NodeItem";
import { FocusCard } from "./FocusCard";

export const VIEW_META: Record<Exclude<View, "outline">, { title: string; empty: string; icon: string }> = {
  today: { title: "Today", empty: "Nothing due today. Enjoy the break ☕", icon: "sun" },
  week: { title: "This week", empty: "Nothing planned this week.", icon: "calendar" },
  board: { title: "Board", empty: "", icon: "board" },
  p1: { title: "Important", empty: "Nothing important yet. Type !1 in any bullet to mark it.", icon: "flag" },
  overdue: { title: "Overdue", empty: "Nothing overdue 🎉", icon: "alert" },
  all: { title: "All todos", empty: "No todos yet.", icon: "list" },
  logbook: { title: "Logbook", empty: "Nothing logged yet.", icon: "logbook" },
  home: { title: "Home", empty: "", icon: "sparkle" },
};

export function collectTasks(nodes: Nodes): OutlineNode[] {
  const out: OutlineNode[] = [];
  const walk = (id: string) => {
    for (const c of nodes[id]?.children ?? []) {
      const n = nodes[c];
      if (!n || n.ghost || n.logged || c === VAULT) continue; // logged work lives in the Logbook; the Vault stays out
      if (n.todo) out.push(n);
      walk(c);
    }
  };
  walk(ROOT);
  return out;
}

export function matches(view: Exclude<View, "outline">, n: OutlineNode): boolean {
  switch (view) {
    case "today":
      return !n.done && !!n.due && diffDays(n.due) <= 0;
    case "week":
      // Open work due this week or earlier; the done ones stay visible under their day.
      return !!n.due && (n.done ? diffDays(n.due, weekStart()) >= 0 && diffDays(n.due, addDays(weekStart(), 6)) <= 0 : diffDays(n.due, addDays(weekStart(), 6)) <= 0);
    case "overdue":
      return !n.done && !!n.due && diffDays(n.due) < 0;
    case "p1":
      return !n.done && n.priority === 1;
    case "all":
    case "board":
      return true;
    case "logbook":
    case "home":
      return false;
  }
}

export function useViewCounts() {
  const nodes = useCalmNodes();
  return useMemo(() => {
    const tasks = collectTasks(nodes);
    return {
      today: tasks.filter((t) => matches("today", t)).length,
      board: tasks.filter((t) => t.doing && !t.done).length,
      week: tasks.filter((t) => !t.done && matches("week", t)).length,
      p1: tasks.filter((t) => matches("p1", t)).length,
      overdue: tasks.filter((t) => matches("overdue", t)).length,
      all: tasks.filter((t) => !t.done).length,
      // Completed and waiting for "Log Now".
      logbook: tasks.filter((t) => t.done).length,
    };
  }, [nodes]);
}

const sortTasks = (a: OutlineNode, b: OutlineNode) =>
  Number(!!a.done) - Number(!!b.done) ||
  (a.due ?? "9999").localeCompare(b.due ?? "9999") ||
  (a.priority ?? 9) - (b.priority ?? 9);

export function TaskView({ view }: { view: Exclude<View, "outline"> }) {
  const nodes = useCalmNodes();
  const meta = VIEW_META[view];
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const groups = useMemo(() => {
    const list = collectTasks(nodes).filter((n) => matches(view, n)).sort(sortTasks);
    if (view === "today") {
      return [
        { label: "Overdue", items: list.filter((n) => diffDays(n.due!) < 0) },
        { label: "Today", items: list.filter((n) => diffDays(n.due!) === 0) },
      ]
        .filter((g) => g.items.length)
        // The page is already titled Today: label the group only next to Overdue.
        .map((g, _i, all) => (all.length === 1 && g.label === "Today" ? { ...g, label: "" } : g));
    }
    if (view === "week") {
      const start = weekStart();
      const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
      const groups: { label: string; items: OutlineNode[]; hint?: string }[] = [
        { label: "Overdue", items: list.filter((n) => !n.done && n.due! < start) },
        ...days.map((d) => ({
          label: formatDay(d),
          items: list.filter((n) => n.due === d),
          hint: d < todayISO() ? "past" : "",
        })),
      ];
      return groups.filter((g) => g.items.length || g.label !== "Overdue");
    }
    if (view === "all") {
      return [
        { label: "Open", items: list.filter((n) => !n.done) },
        { label: "Bloomed", items: list.filter((n) => n.done) },
      ].filter((g) => g.items.length);
    }
    return list.length ? [{ label: "", items: list }] : [];
  }, [nodes, view]);

  return (
    <div className="outline">
      <header className="topbar">
        <MenuButton />
        <span className="crumb-static">
          <Icon name={meta.icon} size={14} /> {meta.title}
        </span>
      </header>
      <div className="page">
        <div className="home-head">
          <h1>{meta.title}</h1>
        </div>
        {view === "today" && <FocusCard />}
        {groups.length === 0 && <p className="empty">{meta.empty}</p>}
        {groups.map((g) => (
          <section key={g.label} className={`task-group${"hint" in g && g.hint ? ` is-${g.hint}` : ""}`}>
            {g.label && <h2>{g.label}</h2>}
            {view === "week" && g.items.length === 0 && <p className="day-empty">Nothing planned</p>}
            {g.items.map((n) => {
              const project = projectOf(nodes, n.id);
              // Path below the project; the project itself is shown as its own label.
              const path = ancestors(nodes, n.id).filter((a) => a.id !== ROOT && a.id !== project?.id);
              const due = n.due ? formatDue(n.due) : null;
              const open_ = expanded.has(n.id) && n.children.length > 0;
              return (
                <div key={n.id} className="task-wrap">
                {n.children.length > 0 && (
                  <button
                    className={`caret-btn task-caret${open_ ? "" : " is-collapsed"}`}
                    aria-label={open_ ? "Hide sub-items" : "Show sub-items"}
                    title={open_ ? "Hide sub-items" : "Show sub-items"}
                    onClick={() => toggle(n.id)}
                  >
                    <Icon name="chevron" />
                  </button>
                )}
                <div className={`task${n.done ? " is-done" : ""}`}>
                  <button className={`check${n.done ? " is-checked" : ""}`} onClick={() => useStore.getState().toggleDone(n.id)}>
                    <Icon name="check" />
                  </button>
                  <button className="task-body" onClick={() => n.children.length > 0 && toggle(n.id)}>
                    <span className="task-text">{n.text || "Untitled"}</span>
                    {(project || path.length > 0) && (
                      <span className="task-path">
                        {project && (
                          <span className="task-proj">
                            <i style={{ background: projectColor(project.id, project.color) }} />
                            {project.text || "Untitled"}
                          </span>
                        )}
                        {path.length > 0 && <span>{path.map((p) => p.text || "…").join(" / ")}</span>}
                      </span>
                    )}
                  </button>
                  <span className="chips">
                    {n.priority && <span className={`chip prio p${n.priority}`}>P{n.priority}</span>}
                    {due && (
                      <span className={`chip due ${n.done ? "later" : due.tone}`}>
                        <span className="chip-inner">
                          <Icon name="calendar" size={12} />
                          {due.label}
                        </span>
                      </span>
                    )}
                  </span>
                </div>
                {open_ && (
                  <div className="task-sub">
                    {n.children.map((c) => (
                      <NodeItem key={c} id={c} depth={1} />
                    ))}
                  </div>
                )}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
