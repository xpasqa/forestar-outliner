import { useState } from "react";
import { useStore } from "../store";
import { aiJson, AiUnavailable } from "../lib/ai";
import { findInbox, projectColor } from "../lib/project";
import { openLogin, useSync } from "../sync/engine";
import { openSettings } from "./Settings";
import { ROOT } from "../types";
import { Icon } from "./Icon";

interface Move {
  id: string;
  project: string;
}

/** Suggest a project for each Inbox task; move them with one click. */
export function InboxTriage() {
  const nodes = useStore((s) => s.nodes);
  const signedIn = useSync((s) => !!s.user);
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const inbox = findInbox(nodes);
  const tasks = (inbox?.children ?? []).map((id) => nodes[id]).filter((n) => n && !n.ghost && n.text.trim());
  const projects = (nodes[ROOT]?.children ?? [])
    .map((id) => nodes[id])
    .filter((p) => p && p.id !== inbox?.id && !p.ghost && p.text.trim());
  if (!inbox || (!tasks.length && !moves) || !projects.length) return null;

  const pending = (moves ?? []).filter((m) => nodes[m.id]?.parentId === inbox.id && nodes[m.project]);

  const ask = async () => {
    setBusy(true);
    setNote(null);
    try {
      const res = await aiJson<Move[]>("triage", {
        tasks: tasks.slice(0, 100).map((t) => ({ id: t.id, text: t.text })),
        projects: projects.map((p) => ({ id: p.id, name: p.text })),
      });
      setMoves(res);
      if (!res.length) setNote("No clear match. These tasks can stay in Inbox for now.");
    } catch (e) {
      setNote(
        e instanceof AiUnavailable
          ? signedIn
            ? "Add your AI key in Settings to sort with AI."
            : "Sign in to let AI sort your Inbox."
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  };

  const move = (m: Move) => useStore.getState().moveToProject(m.id, m.project);
  const skip = (m: Move) => setMoves((all) => (all ?? []).filter((x) => x.id !== m.id));

  return (
    <section className="triage">
      {!moves || !pending.length ? (
        <div className="triage-bar">
          <Icon name="sparkle" size={14} />
          <span>
            {tasks.length} task{tasks.length === 1 ? "" : "s"} in Inbox
          </span>
          <button className="link" onClick={ask} disabled={busy}>
            {busy ? "Sorting…" : "Sort into projects"}
          </button>
          {note && (
            <span className="triage-note">
              {note}{" "}
              {!signedIn && note.startsWith("Sign in") && (
                <button className="link" onClick={openLogin}>
                  Sign in
                </button>
              )}
              {signedIn && note.startsWith("Add your AI key") && (
                <button className="link" onClick={openSettings}>
                  Open Settings
                </button>
              )}
            </span>
          )}
        </div>
      ) : (
        <div className="triage-panel">
          <header>
            <Icon name="sparkle" size={14} />
            <span>Suggested moves</span>
            <button className="btn primary small" onClick={() => pending.forEach(move)}>
              Move all ({pending.length})
            </button>
            <button className="link" onClick={() => setMoves(null)}>
              Close
            </button>
          </header>
          <ul>
            {pending.map((m) => {
              const p = nodes[m.project];
              return (
                <li key={m.id}>
                  <span className="triage-task">{nodes[m.id].text}</span>
                  <Icon name="chevron" size={12} />
                  <span className="task-proj">
                    <i style={{ background: projectColor(p.id) }} />
                    {p.text}
                  </span>
                  <button className="mini ok" title="Move" onClick={() => move(m)}>
                    <Icon name="check" />
                  </button>
                  <button className="mini no" title="Keep in Inbox" onClick={() => skip(m)}>
                    <Icon name="x" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
