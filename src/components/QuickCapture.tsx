import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useStore } from "../store";
import { aiJson, AiUnavailable } from "../lib/ai";
import { parseInline } from "../lib/parse";
import { formatDue, todayISO } from "../lib/dates";
import { findInbox, projectColor } from "../lib/project";
import { ROOT, VAULT, type Priority } from "../types";
import { Icon } from "./Icon";

/** Open/close from anywhere (shortcut, sidebar, floating button). */
export const useCapture = create<{ open: boolean }>(() => ({ open: false }));
export const openCapture = () => useCapture.setState({ open: true });
const closeCapture = () => useCapture.setState({ open: false });

interface Added {
  id: string;
  text: string;
  project: string;
  projectId: string;
  due?: string;
  priority?: Priority;
}

interface Parsed {
  text: string;
  due: string | null;
  priority: number | null;
  project: string | null;
}

/**
 * Quick capture: type anything, press Enter, it lands as a todo. With AI the
 * note is tidied (date, priority, project picked from plain words); without
 * AI the usual !1 / @tom tokens still work.
 */
export function QuickCapture() {
  const open = useCapture((s) => s.open);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<Added[]>([]);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setAdded([]);
      setError(null);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      abortRef.current?.abort();
      setText("");
      setBusy(false);
    }
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    const raw = text.trim();
    if (!raw || busy) return;
    setError(null);
    setBusy(true);
    const st = useStore.getState();
    const projects = (st.nodes[ROOT]?.children ?? [])
      .filter((id) => id !== VAULT)
      .map((id) => st.nodes[id])
      .filter((p) => p && !p.ghost && p.text.trim());

    let item: { text: string; due?: string; priority?: Priority; projectId?: string };
    try {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const r = await aiJson<Parsed>("parse", { text: raw, today: todayISO(), projects: projects.map((p) => p.text) }, ctrl.signal);
      item = {
        text: r.text || raw,
        due: r.due ?? undefined,
        priority: (r.priority as Priority) ?? undefined,
        projectId: projects.find((p) => p.text === r.project)?.id,
      };
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (!(e instanceof AiUnavailable)) setError((e as Error).message + " Added as typed.");
      // Offline / no AI: understand !1 and @tom tokens the usual way.
      const p = parseInline(raw, true);
      item = { text: p?.text.trim() || raw, due: p?.patch.due, priority: p?.patch.priority };
    }

    const id = st.capture(item);
    const nodes = useStore.getState().nodes;
    const project = nodes[nodes[id]?.parentId ?? ""] ?? findInbox(nodes);
    setAdded((a) => [{ id, text: item.text, project: project?.text ?? "Seeds", projectId: project?.id ?? "", due: item.due, priority: item.priority }, ...a].slice(0, 5));
    setText("");
    setBusy(false);
    inputRef.current?.focus();
  };

  return (
    <div className="capture-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeCapture()}>
      <div className="capture" role="dialog" aria-label="Plant a seed">
        <div className="capture-row">
          <Icon name="plus" size={16} />
          <input
            ref={inputRef}
            autoFocus
            autoCapitalize="sentences"
            autoCorrect="on"
            value={text}
            placeholder="Plant a seed… e.g. tomorrow 3pm team meeting, important"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                closeCapture();
              }
            }}
          />
          {busy ? <span className="capture-busy">Tidying…</span> : <kbd>↵</kbd>}
        </div>
        {error && <p className="capture-error">{error}</p>}
        {added.length > 0 && (
          <ul className="capture-added">
            {added.map((a) => {
              const due = a.due ? formatDue(a.due) : null;
              return (
                <li key={a.id}>
                  <Icon name="check" size={13} />
                  <span className="capture-text">{a.text}</span>
                  {a.priority && <span className={`chip prio p${a.priority}`}>P{a.priority}</span>}
                  {due && <span className={`chip due ${due.tone}`}><span className="chip-inner">{due.label}</span></span>}
                  <span className="task-proj">
                    <i style={{ background: projectColor(a.projectId, useStore.getState().nodes[a.projectId]?.color) }} />
                    {a.project}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="capture-hint">Enter to plant · keep typing to plant more · Esc to close</p>
      </div>
    </div>
  );
}
