import { useAiReady } from "../lib/aiStatus";
import { openSettings } from "./Settings";
import { useState } from "react";
import { useStore, useCalmNodes } from "../store";
import { aiJson, AiUnavailable } from "../lib/ai";
import { diffDays, todayISO } from "../lib/dates";
import { projectColor, projectOf } from "../lib/project";
import type { Nodes, OutlineNode } from "../types";
import { collectTasks } from "./TaskView";
import { Icon } from "./Icon";

interface Pick {
  id: string;
  reason: string;
}

const ageDays = (n: OutlineNode) => Math.max(0, Math.floor((Date.now() - n.createdAt) / 86_400_000));

/** Open tasks, most pressing first, so the AI (or the fallback) sees the important ones. */
function candidates(nodes: Nodes): OutlineNode[] {
  const score = (n: OutlineNode) => {
    let s = 0;
    if (n.due) {
      const d = diffDays(n.due);
      s += d < 0 ? 100 - d : d === 0 ? 90 : d <= 3 ? 60 - d * 5 : 10;
    }
    if (n.priority) s += (5 - n.priority) * 12;
    if (n.doing) s += 30;
    return s + Math.min(ageDays(n), 30);
  };
  return collectTasks(nodes)
    .filter((n) => !n.done && n.text.trim())
    .sort((a, b) => score(b) - score(a))
    .slice(0, 150);
}

/** Without AI: explain the top three by the same score. */
function fallbackPicks(list: OutlineNode[]): Pick[] {
  return list.slice(0, 3).map((n) => {
    const d = n.due ? diffDays(n.due) : null;
    const reason =
      d !== null && d < 0
        ? `Overdue by ${-d} day${d === -1 ? "" : "s"}.`
        : d === 0
          ? "Due today."
          : n.doing
            ? "You already started this."
            : n.priority === 1
              ? "Marked priority 1."
              : d !== null && d <= 3
                ? `Due in ${d} day${d === 1 ? "" : "s"}.`
                : `Waiting for ${ageDays(n)} days.`;
    return { id: n.id, reason };
  });
}

/** "What should I do now?" — up to three tasks with a one-line reason each. */
export function FocusCard() {
  const nodes = useCalmNodes();
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const aiReady = useAiReady();

  const ask = async () => {
    const st = useStore.getState().nodes;
    const list = candidates(st);
    if (!list.length) {
      setPicks([]);
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const tasks = list.map((n) => ({
        id: n.id,
        text: n.text,
        project: projectOf(st, n.id)?.text ?? "",
        due: n.due ?? "",
        priority: n.priority ?? 0,
        ageDays: ageDays(n),
        doing: !!n.doing,
      }));
      setPicks(await aiJson<Pick[]>("focus", { today: todayISO(), tasks }));
    } catch (e) {
      if (!(e instanceof AiUnavailable)) setNote((e as Error).message);
      setPicks(fallbackPicks(list));
    } finally {
      setBusy(false);
    }
  };

  const shown = (picks ?? []).filter((p) => nodes[p.id] && !nodes[p.id].done);

  return (
    <section className="focus">
      {!picks ? (
        aiReady === "missing" ? (
          // AI runs on the user's own key: without one, point to where it goes.
          <button className="focus-ask" onClick={openSettings}>
            <Icon name="sparkle" size={18} />
            <span className="focus-ask-text">
              <b>Let AI pick what to do next</b>
              <span>Connect your own API key in Settings to turn it on</span>
            </span>
            <span className="focus-ask-go" aria-hidden>›</span>
          </button>
        ) : (
          <button className="focus-ask" onClick={ask} disabled={busy}>
            <Icon name="sparkle" size={18} />
            <span className="focus-ask-text">
              <b>{busy ? "Thinking…" : "What should I do now?"}</b>
              <span>AI picks up to three tasks to focus on, with a reason for each</span>
            </span>
            <span className="focus-ask-go" aria-hidden>›</span>
          </button>
        )
      ) : (
        <>
          <header className="focus-head">
            <Icon name="sparkle" size={14} />
            <span>Do these next</span>
            <button className="link" onClick={ask} disabled={busy}>
              {busy ? "Thinking…" : "Ask again"}
            </button>
            <button className="link" onClick={() => setPicks(null)}>
              Hide
            </button>
          </header>
          {note && <p className="focus-note">{note}</p>}
          {shown.length === 0 ? (
            <p className="focus-note">{picks.length ? "Everything bloomed. Nice." : "No open tasks yet."}</p>
          ) : (
            <ol className="focus-list">
              {shown.map((p) => {
                const n = nodes[p.id];
                const proj = projectOf(nodes, n.id);
                return (
                  <li key={p.id}>
                    <button className="check" onClick={() => useStore.getState().toggleDone(n.id)} aria-label="Complete">
                      <Icon name="check" />
                    </button>
                    <div>
                      <div className="focus-text">{n.text}</div>
                      <div className="focus-why">
                        {proj && (
                          <span className="task-proj">
                            <i style={{ background: projectColor(proj.id, proj.color) }} />
                            {proj.text}
                          </span>
                        )}
                        <span>{p.reason}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
