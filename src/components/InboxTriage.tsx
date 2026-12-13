import { useState } from "react";
import { useStore, useCalmNodes } from "../store";
import { aiJson, AiUnavailable } from "../lib/ai";
import { findInbox, projectColor } from "../lib/project";
import { openLogin, useSync } from "../sync/engine";
import { openSettings } from "./Settings";
import { ROOT, VAULT } from "../types";
import { Icon } from "./Icon";

interface Move {
  id: string;
  project: string;
}

/** Suggest a trunk for each seed; graft them with one click. */
export function InboxTriage() {
  const nodes = useCalmNodes();
  const signedIn = useSync((s) => !!s.user);
  const [moves, setMoves] = useState<Move[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const inbox = findInbox(nodes);
  const tasks = (inbox?.children ?? []).map((id) => nodes[id]).filter((n) => n && !n.ghost && n.text.trim());
  const projects = (nodes[ROOT]?.children ?? [])
      .filter((id) => id !== VAULT)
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
      if (!res.length) setNote("No clear match. These seeds can wait here for now.");
    } catch (e) {
      setNote(
        e instanceof AiUnavailable
          ? signedIn
            ? "Add your AI key in Settings to graft with AI."
            : "Sign in to let AI graft your seeds."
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
            {tasks.length} seed{tasks.length === 1 ? "" : "s"} waiting
          </span>
          <button className="link" onClick={ask} disabled={busy}>
            {busy ? "Grafting…" : "Graft into trunks"}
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
            <span>Suggested grafts</span>
            <button className="btn primary small" onClick={() => pending.forEach(move)}>
              Graft all ({pending.length})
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
                    <i style={{ background: projectColor(p.id, p.color) }} />
                    {p.text}
                  </span>
                  <button className="mini ok" title="Graft" onClick={() => move(m)}>
                    <Icon name="check" />
                  </button>
                  <button className="mini no" title="Keep as a seed" onClick={() => skip(m)}>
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
