import { inVault } from "../lib/project";
import { lockVault } from "../lib/vault";
import { DEFAULT_SPACE_TITLE, setPref, usePrefs } from "../lib/prefs";
import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import { ancestors, useStore, useCalmNodes } from "../store";
import { ROOT, VAULT } from "../types";
import { NodeItem } from "./NodeItem";
import { Chips } from "./Chips";
import { Icon } from "./Icon";
import { MenuButton } from "./Drawer";
import { InboxTriage } from "./InboxTriage";
import { findInbox } from "../lib/project";

const EMPTY: string[] = [];

function Title({ id }: { id: string }) {
  const node = useStore((s) => s.nodes[id]);
  const focus = useStore((s) => (s.focus?.id === `title:${id}` ? s.focus : null));
  const doneCount = useStore((s) => (s.nodes[id]?.section ? s.nodes[id].children.filter((c) => s.nodes[c]?.done).length : 0));
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = el.scrollHeight + "px";
  }, [node?.text]);

  useLayoutEffect(() => {
    if (focus && ref.current) {
      ref.current.focus();
      const p = focus.caret === "end" ? ref.current.value.length : focus.caret;
      ref.current.setSelectionRange(p, p);
    }
  }, [focus?.tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!node) return null;
  return (
    <div className="title-row">
      {node.todo && (
        <button className={`check big${node.done ? " is-checked" : ""}`} onClick={() => useStore.getState().toggleDone(id)}>
          <Icon name="check" />
        </button>
      )}
      <textarea
        ref={ref}
        className="title"
        rows={1}
        value={node.text}
        placeholder="Untitled"
        spellCheck={false}
        autoCapitalize="sentences"
        autoCorrect="on"
        onChange={(e) => useStore.getState().setText(id, e.target.value)}
        onKeyDown={(e) => {
          const st = useStore.getState();
          const mod = e.metaKey || e.ctrlKey;
          if (mod && e.key.toLowerCase() === "z") {
            e.preventDefault();
            if (e.shiftKey) st.redo();
            else st.undo();
          } else if (e.key === "Enter") {
            e.preventDefault();
            st.addChild(id, true);
          } else if (e.key === "ArrowDown") {
            const first = node.children[0];
            if (first) {
              e.preventDefault();
              st.requestFocus(first, 0);
            }
          } else if (mod && (e.key === "[" || e.key === ",")) {
            e.preventDefault();
            if (node.parentId) st.zoomTo(node.parentId);
          }
        }}
      />
      <Chips node={node} doneCount={doneCount} />
    </div>
  );
}

export function Outline() {
  const zoomId = useStore((s) => s.zoomId);
  const allChildren = useStore((s) => s.nodes[s.zoomId]?.children ?? EMPTY);
  // The Vault trunk never shows on Home; it opens from the sidebar with its PIN.
  const children = useMemo(() => (zoomId === ROOT ? allChildren.filter((c) => c !== VAULT) : allChildren), [allChildren, zoomId]);
  const nodes = useCalmNodes();
  const hideCompleted = useStore((s) => s.hideCompleted);
  const trail = useMemo(() => ancestors(nodes, zoomId), [nodes, zoomId]);
  const visibleCount = children.filter((c) => !nodes[c]?.logged && !(hideCompleted && nodes[c]?.done)).length;

  const today = new Date().toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" });

  const clickBlank = () => {
    const st = useStore.getState();
    const last = children[children.length - 1];
    const lastNode = last ? st.nodes[last] : null;
    if (lastNode && !lastNode.text && !lastNode.children.length) st.requestFocus(last, "end");
    // Home: clicking empty space must not create a trunk; "Add trunk" does that.
    else if (zoomId === ROOT) return;
    else st.addChild(zoomId);
  };

  return (
    <div className="outline">
      <header className="topbar">
        <MenuButton />
        <nav className="crumbs">
          {zoomId !== ROOT ? (
            <>
              {trail.map((a, i) => (
                // On phones only the nearest parent is shown (the rest are "far").
                <Fragment key={a.id}>
                  <button
                    className={i < trail.length - 1 ? "crumb-far" : "crumb-parent"}
                    aria-label={a.id === ROOT ? "Space" : undefined}
                    onClick={() => useStore.getState().zoomTo(a.id)}
                  >
                    <span className="crumb-back" aria-hidden>‹</span>
                    {a.id === ROOT ? <Icon name="section" size={14} /> : a.text || "Untitled"}
                  </button>
                  <span className={`sep${i < trail.length - 1 ? " crumb-far" : ""}`}>/</span>
                </Fragment>
              ))}
              <span className="crumb-current">{nodes[zoomId]?.text || "Untitled"}</span>
            </>
          ) : (
            <span className="crumb-static">
              <Icon name="section" size={14} /> Space
            </span>
          )}
        </nav>
        {inVault(nodes, zoomId) && (
          <button className="tool vault-lock-btn" onClick={lockVault} aria-label="Lock the Vault" title="Lock the Vault">
            <Icon name="lock" size={15} />
            <span className="tool-label">Lock</span>
          </button>
        )}
        <button
          className={`tool${hideCompleted ? " is-on" : ""}`}
          onClick={() => useStore.getState().setHideCompleted(!hideCompleted)}
          aria-label={hideCompleted ? "Show completed" : "Hide completed"}
        >
          <Icon name={hideCompleted ? "eye" : "eyeOff"} size={15} />
          <span className="tool-label">{hideCompleted ? "Show completed" : "Hide completed"}</span>
        </button>
      </header>

      <div className="page">
        {zoomId === ROOT ? (
          <div className="home-head">
            <p className="eyebrow">{today}</p>
            <SpaceTitle />
          </div>
        ) : (
          <Title id={zoomId} />
        )}

        {(zoomId === ROOT || zoomId === findInbox(nodes)?.id) && <InboxTriage />}

        <div className="tree">
          {children.map((c) => (
            <NodeItem key={c} id={c} depth={0} />
          ))}
          {visibleCount === 0 && zoomId !== ROOT && (
            <button className="empty-start" onClick={() => useStore.getState().addChild(zoomId)}>
              Start writing…
            </button>
          )}
          {zoomId === ROOT && (
            <button className="add-trunk" onClick={() => useStore.getState().addChild(ROOT)}>
              <Icon name="plus" size={15} />
              Add trunk
            </button>
          )}
        </div>
        <div className="blank" onClick={clickBlank} />
      </div>
    </div>
  );
}

/** The home page title: the user's name for their forest, edited in place. */
function SpaceTitle() {
  const title = usePrefs((p) => p.spaceTitle);
  return (
    <h1 className="space-title">
      <input
        aria-label="Space title"
        value={title}
        placeholder={DEFAULT_SPACE_TITLE}
        maxLength={60}
        spellCheck={false}
        autoCapitalize="words"
        size={Math.max(4, (title || DEFAULT_SPACE_TITLE).length)}
        onChange={(e) => setPref("spaceTitle", e.target.value)}
        onBlur={(e) => setPref("spaceTitle", e.target.value.trim())}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </h1>
  );
}
