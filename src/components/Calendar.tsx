import { useMemo, useState, type DragEvent } from "react";
import { useCalmNodes, useStore } from "../store";
import { addDays, fromISO, todayISO, toISO, weekStart } from "../lib/dates";
import { projectColor, projectOf } from "../lib/project";
import { collectTasks } from "./TaskView";
import type { Nodes, OutlineNode } from "../types";
import { Icon } from "./Icon";
import { MenuButton } from "./Drawer";

/**
 * Calendar: dated todos on a real calendar, by week (7 columns) or month
 * (a grid). Drag a card to another day to reschedule; tick it to finish;
 * click its text to open it in Space.
 */
type Mode = "week" | "month";
const MODE_KEY = "forestar:calendar-mode";
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const monthStart = (iso: string) => iso.slice(0, 8) + "01";
function addMonths(iso: string, n: number): string {
  const d = fromISO(monthStart(iso));
  return toISO(new Date(d.getFullYear(), d.getMonth() + n, 1));
}

function byDay(nodes: Nodes): Map<string, OutlineNode[]> {
  const map = new Map<string, OutlineNode[]>();
  for (const t of collectTasks(nodes)) {
    if (!t.due) continue;
    const list = map.get(t.due) ?? [];
    list.push(t);
    map.set(t.due, list);
  }
  for (const list of map.values()) list.sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.priority ?? 9) - (b.priority ?? 9));
  return map;
}

export function Calendar() {
  const nodes = useCalmNodes();
  const today = todayISO();
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === "month" ? "month" : "week"));
  const [anchor, setAnchor] = useState(today); // any day in the shown week / month
  const [picked, setPicked] = useState<string | null>(null); // month: the day opened below the grid
  const [over, setOver] = useState<string | null>(null);
  const tasks = useMemo(() => byDay(nodes), [nodes]);

  const switchMode = (m: Mode) => {
    setMode(m);
    localStorage.setItem(MODE_KEY, m);
    setPicked(null);
  };
  const step = (dir: -1 | 1) => setAnchor((a) => (mode === "week" ? addDays(weekStart(a), 7 * dir) : addMonths(a, dir)));

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart(anchor), i));
  const first = monthStart(anchor);
  const gridStart = weekStart(first);
  const month = fromISO(first).getMonth();
  // Whole weeks (Mon–Sun) covering the month: 5 or 6 rows.
  const daysInMonth = new Date(fromISO(first).getFullYear(), month + 1, 0).getDate();
  const lead = (fromISO(first).getDay() + 6) % 7;
  const gridDays = Array.from({ length: Math.ceil((lead + daysInMonth) / 7) * 7 }, (_, i) => addDays(gridStart, i));

  const label =
    mode === "week"
      ? (() => {
          const a = fromISO(weekDays[0]);
          const b = fromISO(weekDays[6]);
          return a.getMonth() === b.getMonth()
            ? `${a.getDate()} – ${b.getDate()} ${SHORT[b.getMonth()]} ${b.getFullYear()}`
            : `${a.getDate()} ${SHORT[a.getMonth()]} – ${b.getDate()} ${SHORT[b.getMonth()]} ${b.getFullYear()}`;
        })()
      : `${MONTHS[month]} ${fromISO(first).getFullYear()}`;

  // Drag a card onto a day to move its due date there.
  const dropOn = (day: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("text/forestar-task")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (over !== day) setOver(day);
    },
    onDragLeave: (e: DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver(null);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(null);
      const id = e.dataTransfer.getData("text/forestar-task");
      if (id) useStore.getState().patch(id, { due: day, todo: true });
    },
  });

  return (
    <div className="outline">
      <header className="topbar wide">
        <MenuButton />
        <span className="crumb-static">
          <Icon name="calendar" size={14} /> Calendar
        </span>
      </header>
      <div className="board-page cal-page">
        <div className="cal-head">
          <h1>Calendar</h1>
          <div className="cal-controls">
            <div className="cal-modes" role="tablist">
              {(["week", "month"] as const).map((m) => (
                <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "is-on" : ""} onClick={() => switchMode(m)}>
                  {m === "week" ? "Week" : "Month"}
                </button>
              ))}
            </div>
            <div className="cal-nav">
              <button aria-label="Previous" onClick={() => step(-1)}>
                <Icon name="back" size={16} />
              </button>
              <button className="cal-today" onClick={() => (setAnchor(today), setPicked(null))}>
                Today
              </button>
              <button aria-label="Next" onClick={() => step(1)}>
                <Icon name="chevron" size={16} />
              </button>
            </div>
          </div>
        </div>
        <p className="cal-label">{label}</p>

        {mode === "week" ? (
          <div className="cal-week">
            {weekDays.map((d, i) => {
              const list = tasks.get(d) ?? [];
              return (
                <section key={d} className={`cal-col${d === today ? " is-today" : ""}${d < today ? " is-past" : ""}${over === d ? " is-over" : ""}`} {...dropOn(d)}>
                  <h2>
                    <span>{DAYS[i]}</span>
                    <b>{fromISO(d).getDate()}</b>
                  </h2>
                  <div className="cal-cards">
                    {list.map((n) => (
                      <Card key={n.id} n={n} nodes={nodes} today={today} />
                    ))}
                    {!list.length && <span className="cal-free">—</span>}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <>
            <div className="cal-month">
              {DAYS.map((d) => (
                <span key={d} className="cal-dow">
                  {d}
                </span>
              ))}
              {gridDays.map((d) => {
                const list = tasks.get(d) ?? [];
                const out = fromISO(d).getMonth() !== month;
                return (
                  <button
                    key={d}
                    className={`cal-cell${out ? " is-out" : ""}${d === today ? " is-today" : ""}${picked === d ? " is-picked" : ""}${over === d ? " is-over" : ""}`}
                    onClick={() => setPicked(picked === d ? null : d)}
                    {...dropOn(d)}
                  >
                    <span className="cal-num">{fromISO(d).getDate()}</span>
                    <span className="cal-pills">
                      {list.slice(0, 3).map((n) => {
                        const p = projectOf(nodes, n.id);
                        return (
                          <span key={n.id} className={`cal-pill${n.done ? " is-done" : ""}`} draggable onDragStart={(e) => dragStart(e, n.id)}>
                            <i style={{ background: p ? projectColor(p.id, p.color) : "var(--ink-3)" }} />
                            <span>{n.text || "Untitled"}</span>
                          </span>
                        );
                      })}
                      {list.length > 3 && <span className="cal-more">+{list.length - 3} more</span>}
                    </span>
                    <span className="cal-dots" aria-hidden>
                      {list.slice(0, 4).map((n) => {
                        const p = projectOf(nodes, n.id);
                        return <i key={n.id} style={{ background: p ? projectColor(p.id, p.color) : "var(--ink-3)" }} />;
                      })}
                    </span>
                  </button>
                );
              })}
            </div>
            {picked && (
              <section className="cal-day">
                <h2>{fromISO(picked).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</h2>
                {(tasks.get(picked) ?? []).map((n) => (
                  <Card key={n.id} n={n} nodes={nodes} today={today} />
                ))}
                {!(tasks.get(picked) ?? []).length && <p className="cal-free">Nothing planned</p>}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function dragStart(e: DragEvent, id: string) {
  e.stopPropagation();
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/forestar-task", id);
}

function Card({ n, nodes, today }: { n: OutlineNode; nodes: Nodes; today: string }) {
  const p = projectOf(nodes, n.id);
  const late = !n.done && !!n.due && n.due < today;
  const open = () => {
    const st = useStore.getState();
    st.zoomTo(n.parentId ?? "root");
    st.requestFocus(n.id, "end");
  };
  return (
    <article className={`cal-card${n.done ? " is-done" : ""}${late ? " is-late" : ""}`} draggable onDragStart={(e) => dragStart(e, n.id)}>
      <button className={`check${n.done ? " is-checked" : ""}`} aria-label={n.done ? "Not done" : "Done"} onClick={() => useStore.getState().toggleDone(n.id)}>
        <Icon name="check" />
      </button>
      <button className="cal-card-body" onClick={open} title="Open in Space">
        <span className="cal-card-text">{n.text || "Untitled"}</span>
        <span className="cal-card-meta">
          {p && <i style={{ background: projectColor(p.id, p.color) }} />}
          {p?.text}
          {n.priority && <em className={`chip prio p${n.priority}`}>P{n.priority}</em>}
        </span>
      </button>
    </article>
  );
}
