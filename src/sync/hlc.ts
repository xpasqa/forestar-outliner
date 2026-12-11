/**
 * Hybrid logical clock: "<13-digit ms>-<4-digit counter>-<client id>".
 * Strings sort in causal order on one device and roughly in wall-clock order
 * across devices, which is what last-writer-wins per field needs.
 */

export interface ClockState {
  ms: number;
  counter: number;
}

export function makeClock(clientId: string, state: ClockState = { ms: 0, counter: 0 }, now: () => number = Date.now) {
  let { ms, counter } = state;
  return {
    next(): string {
      const t = now();
      if (t > ms) {
        ms = t;
        counter = 0;
      } else {
        counter++;
        if (counter > 9999) {
          // Ran out of counter in one millisecond: borrow the next one.
          ms++;
          counter = 0;
        }
      }
      return `${String(ms).padStart(13, "0")}-${String(counter).padStart(4, "0")}-${clientId}`;
    },
    state(): ClockState {
      return { ms, counter };
    },
  };
}

export type Clock = ReturnType<typeof makeClock>;

export function randomId(len = 12): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}
