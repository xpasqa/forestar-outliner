/**
 * Fractional indexing: sibling order is a string key per node, compared
 * lexicographically. Inserting between two siblings only creates a key for the
 * inserted node, so concurrent inserts on two devices never conflict.
 *
 * Keys use base-62 digits and never end in "0" (that keeps a gap available
 * between any two keys).
 */

export const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

/** Longest key we create before re-spacing a sibling list (server limit is 128). */
export const MAX_KEY_LEN = 48;

/** A key strictly between a and b. a = "" means "before everything", b = null means "after everything". */
export function keyBetween(a: string, b: string | null): string {
  if (b !== null && a >= b) throw new Error(`keyBetween: ${a} >= ${b}`);
  if (a.endsWith("0") || (b !== null && b.endsWith("0"))) throw new Error("keys must not end in 0");
  return midpoint(a, b);
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    // Shared prefix: recurse on the rest.
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? DIGITS.indexOf(a[0]) : 0;
  const db = b !== null ? DIGITS.indexOf(b[0]) : BASE;
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)];
  // Adjacent digits.
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da] + midpoint(a.slice(1), null);
}

/** n evenly spaced keys of equal length, for (re)building a sibling list. */
export function spreadKeys(n: number): string[] {
  if (n <= 0) return [];
  let len = 1;
  while (BASE ** len <= n * 2) len++;
  const span = BASE ** len;
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    let v = Math.floor((i * span) / (n + 1));
    let s = "";
    for (let k = 0; k < len; k++) {
      s = DIGITS[v % BASE] + s;
      v = Math.floor(v / BASE);
    }
    s = s.replace(/0+$/, "");
    out.push(s || "1");
  }
  return out;
}
