import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "../store";
import { flushEdits, focusedNodeId } from "../lib/editing";
import { Icon } from "./Icon";

/**
 * Touch keyboards have no Tab, ⌘Z or ⌘Enter, so while a bullet is being edited
 * on a phone or tablet, a bar sits right above the keyboard with those actions.
 * Buttons never take focus, so the keyboard stays up.
 */
export function MobileToolbar() {
  // Phones and small tablets only, not touch laptops or desktops.
  const [touch] = useState(() => window.matchMedia("(pointer: coarse) and (max-width: 820px)").matches);
  const [nodeId, setNodeId] = useState<string | null>(null);
  // Bottom edge of what is visible, in page coordinates (keyboard excluded).
  const [visibleBottom, setVisibleBottom] = useState(() => window.innerHeight);
  const [keyboard, setKeyboard] = useState(false);

  // Which bullet is being edited.
  useEffect(() => {
    if (!touch) return;
    const update = () => setNodeId(focusedNodeId());
    const onOut = () => setTimeout(update, 0); // focus may be moving to another bullet
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", onOut);
    };
  }, [touch]);

  // Sit on top of the on-screen keyboard (the visual viewport shrinks for it).
  useEffect(() => {
    const vv = window.visualViewport;
    if (!touch || !vv) return;
    // The keyboard is up when the visible height drops well below the tallest
    // height seen (iOS shrinks only the visual viewport, Android the window too).
    let tallest = Math.max(window.innerHeight, vv.height);
    const place = () => {
      tallest = Math.max(tallest, window.innerHeight, vv.height);
      // Measured from the top: on iOS the page's own height does not always shrink
      // with the keyboard, so anchoring to the bottom put the bar behind it.
      setVisibleBottom(vv.offsetTop + vv.height);
      setKeyboard(tallest - vv.height > 120);
    };
    const reset = () => {
      tallest = 0;
      setTimeout(place, 300); // after the rotation settles
    };
    place();
    vv.addEventListener("resize", place);
    vv.addEventListener("scroll", place);
    window.addEventListener("orientationchange", reset);
    return () => {
      vv.removeEventListener("resize", place);
      vv.removeEventListener("scroll", place);
      window.removeEventListener("orientationchange", reset);
    };
  }, [touch]);

  const open = touch && keyboard && nodeId !== null;
  useEffect(() => {
    document.body.classList.toggle("has-kbd-bar", open);
    return () => document.body.classList.remove("has-kbd-bar");
  }, [open]);

  // Keep the line being edited above the bar and the keyboard.
  useEffect(() => {
    if (!open) return;
    const el = document.activeElement as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const limit = visibleBottom - (window.visualViewport?.offsetTop ?? 0) - 72;
    if (r.bottom > limit) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [open, visibleBottom, nodeId]);

  if (!open) return null;

  const caret = () => {
    const el = document.activeElement as HTMLTextAreaElement | null;
    return el?.selectionStart ?? 0;
  };
  // Every action first commits what was typed, then acts on the bullet in focus.
  const run = (fn: (id: string) => void) => () => {
    const id = focusedNodeId() ?? nodeId;
    if (!id) return;
    flushEdits();
    fn(id);
  };
  const st = () => useStore.getState();

  return (
    <div className="kbd-bar" style={{ top: visibleBottom }} role="toolbar" aria-label="Editing">
      <Btn label="Outdent" icon="outdent" onClick={run((id) => st().outdent(id, caret()))} />
      <Btn label="Indent" icon="indent" onClick={run((id) => st().indent(id, caret()))} />
      <Sep />
      <Btn label="Move up" icon="up" onClick={run((id) => st().moveSibling(id, -1, caret()))} />
      <Btn label="Move down" icon="down" onClick={run((id) => st().moveSibling(id, 1, caret()))} />
      <Sep />
      <Btn label="Undo" icon="undo" onClick={run(() => st().undo())} />
      <Btn label="Redo" icon="redo" onClick={run(() => st().redo())} />
      <Sep />
      <Btn label="Complete" icon="check" onClick={run((id) => st().toggleDone(id))} />
      <Btn
        label="More actions"
        icon="sparkle"
        onClick={run((id) => {
          const row = document.querySelector(`[data-node-id="${CSS.escape(id)}"] .row`) as HTMLElement | null;
          const r = row?.getBoundingClientRect();
          st().openMenu({ id, x: (r?.left ?? 16) + 24, y: (r?.bottom ?? 80) + 4 });
        })}
      />
      <Sep />
      <Btn label="Hide keyboard" icon="keyboard" onClick={() => (document.activeElement as HTMLElement | null)?.blur()} />
    </div>
  );
}

function Btn({ label, icon, onClick }: { label: string; icon: string; onClick: () => void }): ReactNode {
  return (
    <button
      type="button"
      className="kbd-btn"
      aria-label={label}
      title={label}
      tabIndex={-1}
      // Keep focus (and the keyboard) in the bullet being edited.
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <Icon name={icon} size={20} />
    </button>
  );
}

const Sep = () => <span className="kbd-sep" aria-hidden />;
