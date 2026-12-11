import { useRef } from "react";
import { useStore } from "../store";
import { formatDue } from "../lib/dates";
import { isProject, projectStats } from "../lib/project";
import type { OutlineNode, Priority } from "../types";
import { Icon } from "./Icon";

export function Chips({ node, doneCount }: { node: OutlineNode; doneCount: number }) {
  const dateRef = useRef<HTMLInputElement>(null);
  const patch = useStore((s) => s.patch);

  const cyclePriority = () => {
    const next = node.priority === 4 ? undefined : node.priority ? node.priority + 1 : 1;
    patch(node.id, { priority: next as Priority | undefined });
  };

  const openDate = () => {
    const el = dateRef.current;
    if (!el) return;
    try {
      el.showPicker();
    } catch {
      el.focus();
      el.click();
    }
  };

  const due = node.due ? formatDue(node.due) : null;
  const project = isProject(node);
  // A project counts every task nested under it; a plain section counts its direct children.
  const total = useStore((s) =>
    project ? projectStats(s.nodes, node.id).total : node.children.filter((c) => s.nodes[c] && !s.nodes[c].ghost).length,
  );
  const done = useStore((s) => (project ? projectStats(s.nodes, node.id).done : doneCount));
  const showProgress = (project || node.section) && total > 0;

  return (
    <span className="chips">
      {showProgress && (
        <span className="chip progress" title={`${done} of ${total} bloomed`}>
          <span className="bar">
            <span style={{ width: `${(done / total) * 100}%` }} />
          </span>
          {done}/{total}
        </span>
      )}
      {node.priority && (
        <button className={`chip prio p${node.priority}`} tabIndex={-1} title="Click to change priority" onClick={cyclePriority}>
          P{node.priority}
        </button>
      )}
      {due && (
        <span className={`chip due ${node.done ? "later" : due.tone}`}>
          <button tabIndex={-1} onClick={openDate} title="Change date">
            <Icon name="calendar" size={12} />
            {due.label}
          </button>
          <button className="rm" tabIndex={-1} title="Remove date" onClick={() => patch(node.id, { due: undefined })}>
            <Icon name="x" size={10} />
          </button>
        </span>
      )}
      <input
        ref={dateRef}
        type="date"
        className="date-input"
        tabIndex={-1}
        value={node.due ?? ""}
        onChange={(e) => patch(node.id, { due: e.target.value || undefined, todo: true })}
      />
    </span>
  );
}

/** Open the date picker for a bullet from elsewhere (e.g. the menu). */
export function openDatePicker(id: string) {
  const input = document.querySelector<HTMLInputElement>(`[data-node-id="${id}"] .date-input`);
  if (!input) return;
  try {
    input.showPicker();
  } catch {
    input.focus();
  }
}
