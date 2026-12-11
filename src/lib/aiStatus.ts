import { useEffect } from "react";
import { create } from "zustand";
import { api } from "../sync/api";
import { useSync } from "../sync/engine";

/**
 * Whether AI can run: Forestar uses the user's own provider key (BYOK), saved
 * on their account. "unknown" until checked; signed out counts as "missing".
 */
export type AiReady = "unknown" | "ready" | "missing";

export const useAiStatus = create<{ ready: AiReady }>(() => ({ ready: "unknown" }));
export const setAiConfigured = (configured: boolean) => useAiStatus.setState({ ready: configured ? "ready" : "missing" });

/** Checks once per sign-in and keeps the answer current. */
export function useAiReady(): AiReady {
  const userId = useSync((s) => s.user?.id ?? null);
  const ready = useAiStatus((s) => s.ready);
  useEffect(() => {
    if (!userId) {
      setAiConfigured(false);
      return;
    }
    let live = true;
    api
      .aiSettings()
      .then((s) => live && setAiConfigured(s.configured))
      .catch(() => live && useAiStatus.setState({ ready: "unknown" })); // offline: don't nag
    return () => {
      live = false;
    };
  }, [userId]);
  return ready;
}
