import { memo, useCallback, useEffect, useLayoutEffect, useRef, type CSSProperties, type DragEvent, type KeyboardEvent } from "react";
import { ancestors, useStore, type DropPos } from "../store";
import { isProject, projectColor } from "../lib/project";
import { parseInline } from "../lib/parse";
import { AI_LABEL } from "../lib/ai";
import { Chips } from "./Chips";
import { Icon } from "./Icon";
import { openBulletMenu } from "./BulletMenu";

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

  // Textarea grows with its content, and re-fits when its width changes
  // (sidebar toggled, window resized, web font finished loading).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = el.scrollHeight + "px";
  }, [node?.text]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = "0px";
      el.style.height = el.scrollHeight + "px";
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

  const applyText = useCallback(
    (raw: string, caret: number, final: boolean) => {
      const st = useStore.getState();
      const parsed = parseInline(raw, final);
      if (!parsed) {
        if (raw !== st.nodes[id]?.text) st.setText(id, raw);
        return;
      }
      st.setText(id, parsed.text);
      st.patch(id, parsed.patch);
      const pos = parsed.mapCaret(caret);
      requestAnimationFrame(() => ref.current?.setSelectionRange(pos, pos));
    },
    [id],
  );

  const openMenu = useCallback(() => {
    const row = ref.current?.closest(".row") as HTMLElement | null;
    const r = (row ?? ref.current!).getBoundingClientRect();
    useStore.getState().openMenu({ id, x: r.left + 24, y: r.bottom + 4 });
  }, [id]);

  if (!node) return null;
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

    if (e.nativeEvent.isComposing) return;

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
      style={isProject(node) ? ({ "--proj": projectColor(id) } as CSSProperties) : undefined}
      data-depth={depth}
      data-node-id={id}
    >
      <div
        ref={rowRef}
        className={`row${node.done ? " is-done" : ""}${dropPos ? ` drop-${dropPos}` : ""}${dragging ? " is-dragging" : ""}`}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {!node.ghost && (
          <button
            className="more-btn"
            tabIndex={-1}
            aria-label="More actions"
            title="More actions"
            onClick={(e) => openBulletMenu(id, e.currentTarget)}
          >
            <Icon name="more" size={16} />
          </button>
        )}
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
          value={node.text}
          placeholder={isProject(node) ? "Trunk name…" : node.section ? "Branch name…" : ""}
          onChange={(e) => applyText(e.target.value, e.target.selectionStart, false)}
          onBlur={(e) => applyText(e.target.value, e.target.selectionStart, true)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text/plain");
            if (!text.includes("\n")) return;
            e.preventDefault();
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
