import { ROOT, type Nodes } from "../types";

/**
 * Legacy localStorage persistence. Data now lives in IndexedDB (see
 * sync/engine.ts); this is only read once to migrate older saves.
 */

export interface Persisted {
  nodes: Nodes;
  hideCompleted: boolean;
}

const KEY = "bulet:v2";

export function loadState(): Persisted | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Persisted;
    if (!data.nodes?.[ROOT]) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveState(data: Persisted) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) {
    console.warn("Failed to save", e);
  }
}
