import { memo, useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties, type DragEvent, type KeyboardEvent } from "react";
import { ancestors, useStore, type DropPos } from "../store";
import { isProject, projectColor } from "../lib/project";
import { parseInline } from "../lib/parse";
import { fitHeight, registerFlusher } from "../lib/editing";
import { AI_LABEL } from "../lib/ai";
import { Chips } from "./Chips";
import { Icon } from "./Icon";

const isMac = navigator.platform.toLowerCase().includes("mac");

function NodeItemImpl({ id, depth }: { id: string; depth: number }) {
  const node = useStore((s) => s.nodes[id]);
  const running = useStore((s) => s.aiRunning[id]);
  const aiError = useStore((s) => s.aiError[id]);
  const hideCompleted = useStore((s) => s.hideCompleted);
  const focus = useStore((s) => (s.focus?.id === id ? s.focus : null));
  const hasGhostKids = useStore((s) => !!s.nodes[id]?.children.some((c) => s.nodes[c]?.ghost));
  const doneCount = useStore((s) => (s.nodes[id]?.section ? s.nodes[id].children.filter((c) => s.nodes[c]?.done).length : 0));
  const dropPos = useStore((s) => (s.drop?.overId === id ? s.drop.pos : null));
  const dragging = useStore((s) => s.dragId === id);
  const ref = useRef<HTMLTextAreaElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);

  // ── Text editing ──
  // The textarea owns what is being typed. The store gets it a moment later
  // (or right before any structural action), so a keystroke does not re-render
  // the app, and a phone keyboard's composition (predictive text, autocorrect)
  // is never interrupted by React writing the value back.
  const committed = useRef(node?.text ?? "");
  const composing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Typed into since the last blur: only then does leaving the field run the
  // final inline parse (a trailing "@fri" with no space after it).
  const edited = useRef(false);
  // The field was empty before this input (its first letter gets capitalized).
  const wasEmpty = useRef(!node?.text);

  const flush = useCallback(
    (final: boolean) => {
      clearTimeout(timer.current);
      timer.current = undefined;
      const el = ref.current;
      if (!el) return;
      if (composing.current && !final) return; // compositionend schedules another flush
      // Untouched fields do nothing: flushing every bullet must not re-parse
      // (and re-patch) text that merely contains "!p1" or "@tom".
      if (final ? !edited.current : el.value === committed.current) return;
      if (final) edited.current = false;
      const st = useStore.getState();
      if (!st.nodes[id]) return;
      const raw = el.value;
      const parsed = parseInline(raw, final);
      if (!parsed) {
        committed.current = raw;
        if (raw !== st.nodes[id].text) st.setText(id, raw);
        return;
      }
      const focused = document.activeElement === el;
      const caret = el.selectionStart;
      committed.current = parsed.text;
      el.value = parsed.text;
      st.setText(id, parsed.text);
      st.patch(id, parsed.patch);
      if (focused) {
        const pos = parsed.mapCaret(caret);
        el.setSelectionRange(pos, pos);
      }
      fitHeight(el, true);
    },
    [id],
  );
  const scheduleFlush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(false), 700);
  }, [flush]);

  useEffect(() => {
    const unregister = registerFlusher(id, () => flush(false));
    return () => {
      unregister();
      // Unsaved typing when the row goes away (zoom, view change): keep it.
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
        const el = ref.current;
        const text = el?.value;
        if (text !== undefined && text !== committed.current) {
          queueMicrotask(() => {
            const st = useStore.getState();
            if (st.nodes[id] && st.nodes[id].text !== text) st.setText(id, text);
          });
        }
      }
    };
  }, [id, flush]);

  // The store changed the text (undo, sync from another device, AI, a merge):
  // show it, unless this field holds newer typing that is not flushed yet.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || node === undefined) return;
    if (el.value !== node.text) {
      const typing = document.activeElement === el && el.value !== committed.current;
      if (typing) return;
      el.value = node.text;
      committed.current = node.text;
      wasEmpty.current = !node.text;
    }
    fitHeight(el, true);
  }, [node?.text]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-fit when the width changes (sidebar toggled, window resized, font loaded).

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitHeight(el, true);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Move focus/caret when the store asks.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!focus || !el) return;
    el.focus({ preventScroll: false });
    const pos = focus.caret === "end" ? el.value.length : Math.min(focus.caret, el.value.length);
    el.setSelectionRange(pos, pos);
  }, [focus?.tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const openMenu = useCallback(() => {
    const row = ref.current?.closest(".row") as HTMLElement | null;
    const r = (row ?? ref.current!).getBoundingClientRect();
    useStore.getState().openMenu({ id, x: r.left + 24, y: r.bottom + 4 });
  }, [id]);

  if (!node) return null;
  if (node.logged) return null; // in the Logbook now
  if (hideCompleted && node.done) return null;

  // ── Drag & drop ──
  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", node.text);
    if (rowRef.current) e.dataTransfer.setDragImage(rowRef.current, 30, 14);
    // Defer so the drag image is captured before the row is dimmed.
    requestAnimationFrame(() => useStore.getState().startDrag(id));
  };

  const dropAllowed = () => {
    const st = useStore.getState();
    const dragId = st.dragId;
    if (!dragId || dragId === id || node.ghost) return false;
    return !ancestors(st.nodes, id).some((a) => a.id === dragId);
  };

  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!dropAllowed()) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const r = e.currentTarget.getBoundingClientRect();
    const expanded = node.children.length > 0 && !node.collapsed;
    let pos: DropPos;
    if (e.clientY - r.top < r.height / 2) pos = "before";
    else if (expanded || e.clientX - r.left > 80) pos = "inside";
    else pos = "after";
    useStore.getState().setDrop({ overId: id, pos });
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    const st = useStore.getState();
    if (!st.dragId || !st.drop || !dropAllowed()) return;
    e.preventDefault();
    st.moveNode(st.dragId, id, st.drop.pos);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const st = useStore.getState();
    const el = e.currentTarget;
    const caret = el.selectionStart;
    const selEnd = el.selectionEnd;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const key = e.key;
    const singleLine = el.scrollHeight <= parseFloat(getComputedStyle(el).lineHeight) * 1.6;

    if (e.nativeEvent.isComposing || composing.current) return;
    // Structural keys and shortcuts act on the stored text: commit typing first.
    // (Android keyboards report letters as "Unidentified"/"Process": not structural.)
    if ((key.length > 1 && key !== "Unidentified" && key !== "Process") || mod) flush(false);

    if (mod && key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) st.redo();
      else st.undo();
      return;
    }
    if (mod && key.toLowerCase() === "j") {
      e.preventDefault();
      openMenu();
      return;
    }
    if (mod && key === "Enter") {
      e.preventDefault();
      st.toggleDone(id);
      return;
    }
    if (mod && (key === "]" || key === ".")) {
      e.preventDefault();
      st.zoomTo(id);
      return;
    }
    if (mod && (key === "[" || key === ",")) {
      e.preventDefault();
      const zoomed = st.nodes[st.zoomId];
      if (zoomed?.parentId) {
        const from = st.zoomId;
        st.zoomTo(zoomed.parentId);
        st.requestFocus(from, "end");
      }
      return;
    }
    if (key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const parsed = parseInline(el.value, true);
      let pos = caret;
      if (parsed) {
        st.setText(id, parsed.text);
        st.patch(id, parsed.patch);
        pos = parsed.mapCaret(caret);
      } else if (el.value !== node.text) st.setText(id, el.value);
      st.split(id, pos);
      return;
    }
    if (key === "Enter" && e.shiftKey) {
      e.preventDefault();
      return;
    }
    if (key === "Tab") {
      e.preventDefault();
      if (e.shiftKey) st.outdent(id, caret);
      else st.indent(id, caret);
      return;
    }
    if (key === "Backspace" && caret === 0 && selEnd === 0) {
      if (st.backspaceAtStart(id)) e.preventDefault();
      return;
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      const dir = key === "ArrowUp" ? -1 : 1;
      if ((mod && e.shiftKey) || (e.altKey && e.shiftKey)) {
        e.preventDefault();
        st.moveSibling(id, dir, caret);
        return;
      }
      if (mod) {
        e.preventDefault();
        st.toggleCollapse(id, dir === -1);
        return;
      }
      if (e.shiftKey || e.altKey) return;
      const atEdge = singleLine || (dir === -1 ? caret === 0 : caret === el.value.length);
      if (atEdge) {
        e.preventDefault();
        st.focusSibling(id, dir, dir === -1 && caret === 0 && !singleLine ? "end" : caret);
      }
      return;
    }
    if (key === "Escape") {
      el.blur();
    }
  };

  const children = node.collapsed ? [] : node.children;

  return (
    <div
      className={`node${node.ghost ? " is-ghost" : ""}${node.section ? " is-section" : ""}${isProject(node) ? " is-project" : ""}`}
      style={isProject(node) ? ({ "--proj": projectColor(id, node.color) } as CSSProperties) : undefined}
      data-depth={depth}
      data-node-id={id}
    >
      <div
        ref={rowRef}
        className={`row${node.done ? " is-done" : ""}${dropPos ? ` drop-${dropPos}` : ""}${dragging ? " is-dragging" : ""}`}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <button
          className={`caret-btn${node.children.length ? "" : " is-empty"}${node.collapsed ? " is-collapsed" : ""}`}
          tabIndex={-1}
          aria-label={node.collapsed ? "Expand" : "Collapse"}
          onClick={() => useStore.getState().toggleCollapse(id)}
        >
          <Icon name="chevron" />
        </button>
        <button
          className={`bullet${node.collapsed && node.children.length ? " has-hidden" : ""}`}
          tabIndex={-1}
          title="Click to zoom, drag to move"
          draggable={!node.ghost}
          onDragStart={onDragStart}
          onDragEnd={() => useStore.getState().endDrag()}
          onClick={() => useStore.getState().zoomTo(id)}
        >
          <span />
        </button>
        {node.todo && (
          <button
            className={`check${node.done ? " is-checked" : ""}`}
            tabIndex={-1}
            role="checkbox"
            aria-checked={!!node.done}
            onClick={() => useStore.getState().toggleDone(id)}
          >
            <Icon name="check" />
          </button>
        )}
        <textarea
          ref={ref}
          className="text"
          rows={1}
          spellCheck={false}
          // Phone keyboards: capital first letter, autocorrect (spellCheck off only hides desktop squiggles).
          autoCapitalize="sentences"
          autoCorrect="on"
          defaultValue={node.text}
          placeholder={isProject(node) ? "Trunk name…" : node.section ? "Branch name…" : ""}
          onInput={(e) => {
            const el = e.currentTarget;
            // A bullet's first letter starts in capitals, like a sentence (desktop
            // keyboards don't do it; phone keyboards may skip it after Enter).
            if (!composing.current && wasEmpty.current && /^\p{Ll}/u.test(el.value)) {
              const caret = el.selectionStart;
              el.value = el.value[0].toUpperCase() + el.value.slice(1);
              el.setSelectionRange(caret, caret);
            }
            wasEmpty.current = el.value.length === 0;
            fitHeight(e.currentTarget, false);
            edited.current = true;
            scheduleFlush();
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={(e) => {
            composing.current = false;
            const el = e.currentTarget;
            if (wasEmpty.current && /^\p{Ll}/u.test(el.value)) {
              const caret = el.selectionStart;
              el.value = el.value[0].toUpperCase() + el.value.slice(1);
              el.setSelectionRange(caret, caret);
            }
            wasEmpty.current = el.value.length === 0;
            scheduleFlush();
          }}
          onBlur={() => {
            composing.current = false;
            flush(true);
            // A trunk left empty (no name, nothing inside) is dropped, so stray
            // "Trunk name…" rows do not pile up.
            useStore.getState().dropEmptyTrunk(id);
          }}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text/plain");
            if (!text.includes("\n")) return;
            e.preventDefault();
            flush(false);
            const el = e.currentTarget;
            const before = el.value.slice(0, el.selectionStart);
            const after = el.value.slice(el.selectionEnd);
            useStore.getState().setText(id, before + after);
            useStore.getState().pasteLines(id, before.length, text.split(/\r?\n/));
          }}
        />
        <Chips node={node} doneCount={doneCount} />
        {node.ghost ? (
          <span className="ghost-actions">
            <button className="mini ok" title="Accept" onClick={() => useStore.getState().acceptGhost(id)}>
              <Icon name="check" />
            </button>
            <button className="mini no" title="Discard" onClick={() => useStore.getState().discardGhost(id)}>
              <Icon name="x" />
            </button>
          </span>
        ) : (
          <button className="ai-btn" tabIndex={-1} title="AI actions (⌘J)" onClick={openMenu}>
            <Icon name="sparkle" />
          </button>
        )}
      </div>

      {(children.length > 0 || running || hasGhostKids || aiError) && (
        <div className="children">
          {children.map((c) => (
            <NodeItem key={c} id={c} depth={depth + 1} />
          ))}
          {running && (
            <div className="ai-thinking">
              <span className="dots"><i /><i /><i /></span>
              {AI_LABEL[running]}…
              <button className="link" onClick={() => useStore.getState().cancelAi(id)}>Cancel</button>
            </div>
          )}
          {aiError && !running && (
            <div className="ai-error" role="alert">
              <Icon name="alert" size={14} />
              <span>{aiError}</span>
              <button className="link" onClick={() => useStore.getState().dismissAiError(id)}>Dismiss</button>
            </div>
          )}
          {!running && hasGhostKids && !node.ghost && (
            <div className="ai-bar">
              <Icon name="sparkle" />
              <span>AI draft</span>
              <button onClick={() => useStore.getState().acceptAll(id)}>Accept all</button>
              <button onClick={() => useStore.getState().discardAll(id)}>Discard</button>
              <button onClick={() => useStore.getState().retryAi(id)}>Try again</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const NodeItem = memo(NodeItemImpl);
