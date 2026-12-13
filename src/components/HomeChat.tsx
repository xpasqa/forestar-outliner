import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useCalmNodes, useStore } from "../store";
import { useSync } from "../sync/engine";
import { AiUnavailable, chatHome, type ChatMessage, type HomeTask } from "../lib/ai";
import { parseReply, type AddTodosAction } from "../lib/homeActions";
import { formatDue, todayISO } from "../lib/dates";
import { projectColor, projectOf } from "../lib/project";
import { collectTasks } from "./TaskView";
import { ROOT, VAULT, type Nodes } from "../types";
import { Icon } from "./Icon";
import { MenuButton } from "./Drawer";
import { openSettings } from "./Settings";

/**
 * Home: a quiet place to talk things through with the assistant. It sees the
 * open todos (never the Vault), helps decide what to do now, plans and
 * brainstorms, and proposes todos the user adds with a click. When a talk
 * ends the user keeps it (under the "Talks" trunk) or lets it go.
 */

interface Turn extends ChatMessage {
  /** Proposals already added, by index. */
  added?: Record<number, string>;
}

const useHome = create<{ turns: Turn[]; saved: boolean }>(() => ({ turns: [], saved: false }));

const SUGGESTIONS = [
  { label: "What should I do now?", icon: "sun" },
  { label: "Plan my week", icon: "calendar" },
  { label: "Brainstorm an idea with me", icon: "sparkle" },
  { label: "Help me schedule something", icon: "list" },
];

function firstName(email: string | undefined): string {
  const part = email?.split("@")[0].split(/[^A-Za-z]+/).find((p) => p.length > 1);
  return part ? part[0].toUpperCase() + part.slice(1).toLowerCase() : "";
}

function homeContext(nodes: Nodes): { trunks: string[]; tasks: HomeTask[] } {
  const trunks = (nodes[ROOT]?.children ?? []).filter((c) => c !== VAULT).map((c) => nodes[c]?.text ?? "").filter(Boolean);
  const tasks = collectTasks(nodes)
    .filter((n) => !n.done)
    .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || (a.priority ?? 9) - (b.priority ?? 9))
    .slice(0, 150)
    .map((n) => ({
      text: n.text.slice(0, 300),
      trunk: projectOf(nodes, n.id)?.text.slice(0, 200) || undefined,
      due: n.due,
      priority: n.priority,
      doing: n.doing || undefined,
    }));
  return { trunks, tasks };
}

export function HomeChat() {
  const turns = useHome((s) => s.turns);
  const saved = useHome((s) => s.saved);
  const name = firstName(useSync((s) => s.user?.email));
  const nodes = useCalmNodes();
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noKey, setNoKey] = useState(false);
  const [ending, setEnding] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, streaming]);
  useEffect(() => () => abort.current?.abort(), []);

  const ask = async (text: string) => {
    const t = text.trim();
    if (!t || streaming !== null) return;
    const history: Turn[] = [...useHome.getState().turns, { role: "user", content: t }];
    useHome.setState({ turns: history, saved: false });
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "";
    setError(null);
    setNoKey(false);
    const ctrl = new AbortController();
    abort.current = ctrl;
    setStreaming("");
    try {
      const { trunks, tasks } = homeContext(useStore.getState().nodes);
      const reply = await chatHome(
        { today: todayISO(), name: name || undefined, trunks, tasks, messages: history.map(({ role, content }) => ({ role, content })) },
        (so) => setStreaming(so),
        ctrl.signal,
      );
      useHome.setState({ turns: [...history, { role: "assistant", content: reply }] });
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (e instanceof AiUnavailable) setNoKey(true);
      else setError((e as Error).message || "The AI could not answer.");
    } finally {
      if (abort.current === ctrl) setStreaming(null);
    }
  };

  const add = (turnIndex: number, actionIndex: number, a: AddTodosAction) => {
    const trunkId = useStore.getState().addTodosTo(a.trunk, a.items);
    useHome.setState((s) => ({
      turns: s.turns.map((t, i) => (i === turnIndex ? { ...t, added: { ...t.added, [actionIndex]: trunkId } } : t)),
    }));
  };

  const hasTalk = turns.some((t) => t.role === "user");
  const reset = () => {
    abort.current?.abort();
    useHome.setState({ turns: [], saved: false });
    setEnding(false);
    setError(null);
    setNoKey(false);
    setTimeout(() => inputRef.current?.focus(), 0);
  };
  const save = () => {
    const firstUser = turns.find((t) => t.role === "user")?.content ?? "Talk";
    const title = `${firstUser.replace(/\s+/g, " ").slice(0, 70)}${firstUser.length > 70 ? "…" : ""} · ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
    const lines = turns.map((t) => {
      const { text, actions } = parseReply(t.content);
      const proposed = actions.length ? ` [proposed ${actions.reduce((n, a) => n + a.items.length, 0)} todos]` : "";
      return `${t.role === "user" ? "You" : "Forestar"}: ${text}${proposed}`.slice(0, 9000);
    });
    useStore.getState().saveTalk(title, lines);
    useHome.setState({ saved: true });
  };
  // New chat: offer to keep the talk first (unless already saved).
  const newChat = () => (hasTalk && !saved ? setEnding(true) : reset());

  const composer = (
    <div className="home-compose">
      <textarea
        ref={inputRef}
        rows={1}
        value={draft}
        placeholder={turns.length ? "Reply…" : "Ask, plan or think out loud…"}
        autoCapitalize="sentences"
        autoCorrect="on"
        onChange={(e) => {
          setDraft(e.target.value);
          e.target.style.height = "";
          e.target.style.height = Math.min(e.target.scrollHeight, 200) + "px";
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void ask(draft);
          }
        }}
      />
      <button className="home-send" aria-label="Send" onClick={() => void ask(draft)} disabled={!draft.trim() || streaming !== null}>
        <Icon name="up" size={17} />
      </button>
    </div>
  );

  return (
    <div className="outline home-page">
      <header className="topbar">
        <MenuButton />
        <span className="crumb-static">
          <Icon name="home" size={14} /> Home
        </span>
        {hasTalk && (
          <span className="home-actions">
            <button className="tool" onClick={save} disabled={saved}>
              <Icon name={saved ? "check" : "logbook"} size={15} />
              <span className="tool-label">{saved ? "Saved to Talks" : "Save to Talks"}</span>
            </button>
            <button className="tool" onClick={newChat}>
              <Icon name="plus" size={15} />
              <span className="tool-label">New chat</span>
            </button>
          </span>
        )}
      </header>

      {!turns.length ? (
        <div className="home-hero">
          <h1>{name ? `What’s on your mind, ${name}?` : "What’s on your mind?"}</h1>
          <p>Ask what to do next, plan your day, or think an idea through.</p>
          {composer}
          <div className="home-chips">
            {SUGGESTIONS.map((s) => (
              <button key={s.label} onClick={() => void ask(s.label)}>
                <Icon name={s.icon} size={14} />
                {s.label}
              </button>
            ))}
          </div>
          {noKey && <NoKey />}
        </div>
      ) : (
        <>
          <div className="home-list" ref={listRef}>
            <div className="home-thread">
              {turns.map((t, i) => {
                if (t.role === "user") return <div key={i} className="home-msg user">{t.content}</div>;
                const { text, actions } = parseReply(t.content);
                return (
                  <div key={i} className="home-msg assistant">
                    {text}
                    {actions.map((a, k) => (
                      <Proposal key={k} action={a} addedTo={t.added?.[k]} nodes={nodes} onAdd={() => add(i, k, a)} />
                    ))}
                  </div>
                );
              })}
              {streaming !== null && (
                <div className="home-msg assistant">
                  {parseReply(streaming).text || (
                    <span className="dots">
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </div>
              )}
              {noKey && <NoKey />}
              {error && (
                <div className="guide-error" role="alert">
                  {error}
                </div>
              )}
            </div>
          </div>
          <div className="home-dock">{composer}</div>
        </>
      )}

      {ending && (
        <div className="home-end-backdrop" onClick={(e) => e.target === e.currentTarget && setEnding(false)}>
          <div className="home-end" role="dialog" aria-label="Keep this talk?">
            <h2>Keep this talk?</h2>
            <p>Save it under “Talks” in your Space, or let it go. Nothing is kept anywhere else.</p>
            <div className="home-end-actions">
              <button className="btn-log" onClick={() => (save(), reset())}>
                Save to Talks
              </button>
              <button className="home-discard" onClick={reset}>
                Discard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function NoKey() {
  return (
    <div className="home-nokey">
      <span>Home talks with your own AI provider.</span>
      <button className="link" onClick={openSettings}>
        Connect your own API key
      </button>
    </div>
  );
}

function Proposal({ action, addedTo, nodes, onAdd }: { action: AddTodosAction; addedTo?: string; nodes: Nodes; onAdd: () => void }) {
  const existing = (nodes[ROOT]?.children ?? []).map((c) => nodes[c]).find((n) => n && n.id !== VAULT && n.text.trim().toLowerCase() === action.trunk.toLowerCase());
  const color = existing ? projectColor(existing.id, existing.color) : "var(--ink-3)";
  return (
    <div className="proposal">
      <div className="proposal-head">
        <i style={{ background: color }} />
        <span>
          {action.items.length} {action.items.length === 1 ? "todo" : "todos"} for <b>{action.trunk}</b>
          {!existing && " (new trunk)"}
        </span>
      </div>
      <ul>
        {action.items.map((it, j) => {
          const due = it.due ? formatDue(it.due) : null;
          return (
            <li key={j}>
              <span className="proposal-box" />
              <span className="proposal-text">{it.text}</span>
              {it.priority && <span className={`chip prio p${it.priority}`}>P{it.priority}</span>}
              {due && (
                <span className={`chip due ${due.tone}`}>
                  <span className="chip-inner">
                    <Icon name="calendar" size={12} />
                    {due.label}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {addedTo ? (
        <button className="proposal-done" onClick={() => useStore.getState().zoomTo(addedTo)}>
          <Icon name="check" size={14} /> Added · open {action.trunk}
        </button>
      ) : (
        <button className="btn-log" onClick={onAdd}>
          Add {action.items.length === 1 ? "it" : "them"}
        </button>
      )}
    </div>
  );
}
