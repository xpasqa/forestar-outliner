/**
 * Typing stays inside each bullet's textarea and reaches the store a moment
 * later (see NodeItem), so every keystroke does not re-render the whole app.
 * Anything that acts on the outline from outside the textarea (the mobile
 * toolbar, menus) calls flushEdits() first so it sees the latest text.
 */
const flushers = new Map<string, () => void>();

export function registerFlusher(id: string, flush: () => void): () => void {
  flushers.set(id, flush);
  return () => {
    if (flushers.get(id) === flush) flushers.delete(id);
  };
}

export function flushEdits(): void {
  for (const f of flushers.values()) f();
}

/** The bullet whose text field has focus, if any. */
export function focusedNodeId(): string | null {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el.tagName !== "TEXTAREA" || !el.classList.contains("text")) return null;
  return (el.closest("[data-node-id]") as HTMLElement | null)?.dataset.nodeId ?? null;
}

/** Re-fit a textarea's height to its content without making the page jump. */
export function fitHeight(el: HTMLTextAreaElement, allowShrink: boolean): void {
  if (!allowShrink) {
    if (el.scrollHeight > el.clientHeight) el.style.height = el.scrollHeight + "px";
    return;
  }
  const scroller = scrollParent(el);
  const top = scroller.scrollTop;
  el.style.height = "0px";
  el.style.height = el.scrollHeight + "px";
  if (scroller.scrollTop !== top) scroller.scrollTop = top;
}

function scrollParent(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === "auto" || o === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement) ?? document.documentElement;
}
