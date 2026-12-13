import { useMemo } from "react";
import { readyToLog, useCalmNodes, useStore } from "../store";
import { inVault, projectColor, projectOf } from "../lib/project";
import type { OutlineNode } from "../types";
import { Icon } from "./Icon";
import { MenuButton } from "./Drawer";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Day completed, from doneOn (falls back to when the bullet was made). */
const dayOf = (n: OutlineNode) => n.doneOn ?? new Date(n.createdAt).toISOString().slice(0, 10);

/**
 * Logbook: completed todos taken out of the outline, newest first, by month.
 * "Log Now" moves every completed todo still in the outline in here; unticking
 * one here puts it back where it was.
 */
export function Logbook() {
  const nodes = useCalmNodes();
  const waiting = useMemo(() => readyToLog(nodes).length, [nodes]);

  const months = useMemo(() => {
    const logged = Object.values(nodes).filter((n) => n.logged && !n.ghost && !inVault(nodes, n.id));
    logged.sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || b.createdAt - a.createdAt);
    const now = new Date().getFullYear();
    const groups: { label: string; items: OutlineNode[] }[] = [];
    for (const n of logged) {
      const [y, m] = dayOf(n).split("-").map(Number);
      const label = MONTHS[m - 1] + (y !== now ? ` ${y}` : "");
      const last = groups[groups.length - 1];
      if (last?.label === label) last.items.push(n);
      else groups.push({ label, items: [n] });
    }
    return groups;
  }, [nodes]);

  return (
    <div className="outline">
      <header className="topbar">
        <MenuButton />
        <span className="crumb-static">
          <Icon name="logbook" size={14} /> Logbook
        </span>
      </header>
      <div className="page">
        <div className="home-head">
          <h1>Logbook</h1>
        </div>

        <div className="log-now">
          <button className="btn-log" disabled={!waiting} onClick={() => useStore.getState().logCompleted()}>
            Log Now
          </button>
          <span>
            {waiting
              ? `${waiting} completed ${waiting === 1 ? "todo is" : "todos are"} still in your outline`
              : "Everything completed is logged"}
          </span>
        </div>

        {months.length === 0 && <p className="empty">Completed todos land here after “Log Now”.</p>}
        {months.map((g) => (
          <section key={g.label} className="log-month">
            <h2>{g.label}</h2>
            {g.items.map((n) => {
              const [, m, d] = dayOf(n).split("-").map(Number);
              const project = projectOf(nodes, n.id);
              return (
                <div key={n.id} className="log-row">
                  <button
                    className="check is-checked"
                    role="checkbox"
                    aria-checked
                    title="Not done: put it back in the outline"
                    onClick={() => useStore.getState().unlog(n.id)}
                  >
                    <Icon name="check" />
                  </button>
                  <span className="log-date">
                    {d} {SHORT[m - 1]}
                  </span>
                  <span className="log-text">
                    <span>{n.text || "Untitled"}</span>
                    {project && project.id !== n.id && (
                      <span className="task-proj">
                        <i style={{ background: projectColor(project.id, project.color) }} />
                        {project.text}
                      </span>
                    )}
                  </span>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
