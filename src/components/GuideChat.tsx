import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { aiContextFor, useStore } from "../store";
import { AiUnavailable, chatGuide, PLAN_READY, type ChatMessage } from "../lib/ai";
import { inVault } from "../lib/project";
import { Icon } from "./Icon";
import { openSettings } from "./Settings";

/**
 * "Guide me" as a conversation: the coach asks about the user's situation,
 * they talk it through, then "Add plan to outline" lays the agreed plan out
 * under the bullet (as AI drafts to accept or discard).
 * Desktop: a panel sliding in from the right. Phones: full screen.
 */
export const useGuide = create<{ id: string | null }>(() => ({ id: null }));
export const openGuide = (id: string) => useGuide.setState({ id });
const closeGuide = () => useGuide.setState({ id: null });

// Conversations per bullet, kept while the app is open.
const chats = new Map<string, ChatMessage[]>();

export function GuideChat() {
  const id = useGuide((s) => s.id);
  const text = useStore((s) => (id ? s.nodes[id]?.text : undefined));
  if (!id || text === undefined) return null;
  return <Chat key={id} id={id} title={text} />;
}

function Chat({ id, title }: { id: string; title: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => chats.get(id) ?? []);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [noKey, setNoKey] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const visible = (t: string) => t.replace(PLAN_READY, "").trim();
  const ready = messages.some((m) => m.role === "assistant" && m.content.includes(PLAN_READY));
  const answered = messages.filter((m) => m.role === "user").length > 0;

  const send = async (history: ChatMessage[]) => {
    const st = useStore.getState();
    if (inVault(st.nodes, id)) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setError(null);
    setStreaming("");
    try {
      const reply = await chatGuide(aiContextFor(st.nodes, id), history, (t) => setStreaming(t), ctrl.signal);
      const next = [...history, { role: "assistant" as const, content: reply }];
      chats.set(id, next);
      setMessages(next);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      if (e instanceof AiUnavailable) setNoKey(true);
      else setError((e as Error).message || "The AI could not answer. Try again.");
    } finally {
      if (abort.current === ctrl) setStreaming(null);
    }
  };

  // Open: the coach starts by asking its questions.
  useEffect(() => {
    // Scheduled, so a mount that is immediately undone (React dev) sends nothing.
    const t = messages.length ? undefined : setTimeout(() => void send([]), 0);
    return () => {
      clearTimeout(t);
      abort.current?.abort();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, streaming]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeGuide();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = () => {
    const t = draft.trim();
    if (!t || streaming !== null) return;
    const next = [...messages, { role: "user" as const, content: t }];
    chats.set(id, next);
    setMessages(next);
    setDraft("");
    if (inputRef.current) inputRef.current.style.height = "";
    void send(next);
  };

  const addPlan = () => {
    void useStore.getState().startAi(id, "guide", messages.map((m) => ({ ...m, content: visible(m.content) })));
    chats.delete(id);
    closeGuide();
  };

  const restart = () => {
    abort.current?.abort();
    chats.delete(id);
    setMessages([]);
    setError(null);
    void send([]);
  };

  return (
    <div className="guide-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeGuide()}>
      <aside className="guide" role="dialog" aria-label={`Guide: ${title}`}>
        <header className="guide-head">
          <Icon name="compass" size={18} />
          <div className="guide-title">
            <b>Guide me</b>
            <span>{title || "Untitled"}</span>
          </div>
          <button className="guide-icon" title="Start over" aria-label="Start over" onClick={restart} disabled={!messages.length}>
            <Icon name="undo" size={17} />
          </button>
          <button className="guide-icon" title="Close (Esc)" aria-label="Close" onClick={closeGuide}>
            <Icon name="x" size={18} />
          </button>
        </header>

        <div className="guide-list" ref={listRef}>
          {noKey ? (
            <div className="guide-nokey">
              <p>Guide me talks with your own AI provider.</p>
              <button className="btn-log" onClick={() => (closeGuide(), openSettings())}>
                Connect your own API key
              </button>
            </div>
          ) : (
            <>
              {messages.map((m, i) => (
                <div key={i} className={`msg ${m.role}`}>
                  {visible(m.content)}
                </div>
              ))}
              {streaming !== null && (
                <div className="msg assistant">
                  {visible(streaming) || (
                    <span className="dots">
                      <i />
                      <i />
                      <i />
                    </span>
                  )}
                </div>
              )}
              {error && (
                <div className="guide-error" role="alert">
                  {error}{" "}
                  <button className="link" onClick={() => void send(messages)}>
                    Try again
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {!noKey && (
          <footer className="guide-foot">
            {(ready || answered) && (
              <button className={`guide-plan${ready ? " is-ready" : ""}`} onClick={addPlan} disabled={streaming !== null}>
                <Icon name="sparkle" size={15} />
                {ready ? "Add this plan to the outline" : "Make the plan from what we have"}
              </button>
            )}
            <div className="guide-compose">
              <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                placeholder={answered ? "Reply…" : "Answer the questions…"}
                autoCapitalize="sentences"
                autoCorrect="on"
                onChange={(e) => {
                  setDraft(e.target.value);
                  e.target.style.height = "";
                  e.target.style.height = Math.min(e.target.scrollHeight, 160) + "px";
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
              <button className="guide-send" aria-label="Send" onClick={submit} disabled={!draft.trim() || streaming !== null}>
                <Icon name="up" size={18} />
              </button>
            </div>
          </footer>
        )}
      </aside>
    </div>
  );
}
