import { useMemo, useState, type DragEvent } from "react";
import { ancestors, useStore, useCalmNodes } from "../store";
import { formatDue } from "../lib/dates";
import { projectColor, projectOf } from "../lib/project";
import { ROOT, VAULT, type OutlineNode, type Status } from "../types";
import { collectTasks } from "./TaskView";
import { Icon } from "./Icon";
import { MenuButton } from "./Drawer";

const COLUMNS: { status: Status; title: string; empty: string }[] = [
  { status: "todo", title: "Task", empty: "Nothing waiting" },
  { status: "doing", title: "Process", empty: "Drag a card here when you start it" },
  { status: "done", title: "Bloomed", empty: "Finished tasks bloom here" },
];

const statusOf = (n: OutlineNode): Status => (n.done ? "done" : n.doing ? "doing" : "todo");

const sortCards = (a: OutlineNode, b: OutlineNode) =>
  (a.priority ?? 9) - (b.priority ?? 9) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.createdAt - b.createdAt;

export function Board() {
  const nodes = useCalmNodes();
  const [project, setProject] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<Status | null>(null);

  const projects = (nodes[ROOT]?.children ?? []).filter((id) => id !== VAULT).map((id) => nodes[id]).filter((p) => p && !p.ghost && p.text);

  const cols = useMemo(() => {
    const all = collectTasks(nodes).filter((n) => !project || projectOf(nodes, n.id)?.id === project);
    return COLUMNS.map((c) => ({ ...c, items: all.filter((n) => statusOf(n) === c.status).sort(sortCards) }));
  }, [nodes, project]);

  const onDrop = (e: DragEvent, status: Status) => {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/bulet-card") || dragId;
    setOverCol(null);
    setDragId(null);
    if (id && nodes[id] && statusOf(nodes[id]) !== status) useStore.getState().setStatus(id, status);
  };

  return (
    <div className="outline">
      <header className="topbar wide">
        <MenuButton />
        <span className="crumb-static">
          <Icon name="board" size={14} /> Board
        </span>
      </header>
      <div className="board-page">
        <div className="home-head">
          <h1>Board</h1>
        </div>

        <div className="board-filter">
          <button className={project === null ? "is-on" : ""} onClick={() => setProject(null)}>
            All trunks
          </button>
          {projects.map((p) => (
            <button key={p.id} className={project === p.id ? "is-on" : ""} onClick={() => setProject(project === p.id ? null : p.id)}>
              <i style={{ background: projectColor(p.id, p.color) }} />
              {p.text}
            </button>
          ))}
        </div>

        <div className="board">
          {cols.map((col) => (
            <section
              key={col.status}
              className={`board-col${overCol === col.status ? " is-over" : ""}`}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overCol !== col.status) setOverCol(col.status);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverCol(null);
              }}
              onDrop={(e) => onDrop(e, col.status)}
            >
              <h2>
                {col.title}
                <em>{col.items.length}</em>
              </h2>
              <div className="board-cards">
                {col.items.map((n) => {
                  const p = projectOf(nodes, n.id);
                  const path = ancestors(nodes, n.id).filter((a) => a.id !== ROOT && a.id !== p?.id);
                  const due = n.due ? formatDue(n.due) : null;
                  return (
                    <article
                      key={n.id}
                      className={`card${n.done ? " is-done" : ""}${dragId === n.id ? " is-dragging" : ""}`}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/bulet-card", n.id);
                        requestAnimationFrame(() => setDragId(n.id));
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOverCol(null);
                      }}
                    >
                      <div className="card-top">
                        <button className={`check${n.done ? " is-checked" : ""}`} onClick={() => useStore.getState().toggleDone(n.id)}>
                          <Icon name="check" />
                        </button>
                        <span className="card-text">{n.text || "Untitled"}</span>
                      </div>
                      <div className="card-meta">
                        {p && (
                          <span className="task-proj">
                            <i style={{ background: projectColor(p.id, p.color) }} />
                            {p.text}
                          </span>
                        )}
                        {path.length > 0 && <span className="card-path">{path.map((a) => a.text || "…").join(" / ")}</span>}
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
                    </article>
                  );
                })}
                {col.items.length === 0 && <p className="board-empty">{col.empty}</p>}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
