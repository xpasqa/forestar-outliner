import type { OutlineNode, Priority } from "../types";
import { parseDateToken } from "./dates";

export interface ParseResult {
  text: string;
  patch: Partial<OutlineNode>;
  /** Map an old caret position to the new text. */
  mapCaret: (caret: number) => number;
}

/**
 * Find inline tokens and turn them into attributes:
 *   "# " / "[] " / "[x] " at start → todo / done todo (todos are always opt-in)
 *   "!1" "!2" "!3" "!4"      → priority
 *   "@today" "@tom" "@weekend" "@nextweek" "@nextmonth" "@fri" "@20/12" "@+3" → due date
 * A token is applied once followed by a space, or when `final` (blur / Enter).
 */
export function parseInline(text: string, final: boolean): ParseResult | null {
  const patch: Partial<OutlineNode> = {};
  const ranges: [number, number][] = [];

  const pre = /^(?:\[( |x)?\]|#)\s/i.exec(text);
  if (pre) {
    patch.todo = true;
    if (pre[1]?.toLowerCase() === "x") patch.done = true;
    ranges.push([0, pre[0].length]);
  }

  const re = /(^|\s)(![1-4]|@\S+)(?=\s|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[1].length;
    const end = start + m[2].length;
    const spaceAfter = /\s/.test(text[end] ?? "");
    if (!spaceAfter && !final) continue;

    const tok = m[2].toLowerCase();
    if (tok.startsWith("!")) {
      patch.priority = Number(tok[1]) as Priority;
    } else {
      const due = parseDateToken(tok.slice(1));
      if (!due) continue;
      patch.due = due;
    }
    patch.todo = true;

    let s = start;
    let e = end;
    if (spaceAfter) e += 1;
    else if (m[1]) s -= 1;
    ranges.push([s, e]);
  }

  if (!ranges.length) return null;
  ranges.sort((a, b) => a[0] - b[0]);

  let out = "";
  let last = 0;
  for (const [s, e] of ranges) {
    out += text.slice(last, s);
    last = e;
  }
  out += text.slice(last);
  // Leaving the line: drop the space a removed token left at the end.
  if (final) out = out.trimEnd();

  const mapCaret = (c: number) => {
    let removed = 0;
    for (const [s, e] of ranges) {
      if (e <= c) removed += e - s;
      else if (s < c) removed += c - s;
    }
    return c - removed;
  };

  return { text: out, patch, mapCaret };
}
