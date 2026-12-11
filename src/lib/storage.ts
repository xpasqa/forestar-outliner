import { ROOT, type Nodes } from "../types";

/**
 * Local persistence. The prototype uses localStorage; in Tauri, swap this
 * for SQLite (tauri-plugin-sql) without changing the store.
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
