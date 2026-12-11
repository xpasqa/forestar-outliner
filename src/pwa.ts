/**
 * PWA glue: service worker registration, "new version" prompt, and the
 * browser's install prompt (Android / desktop Chrome; iOS installs via Share).
 */
import { create } from "zustand";
import { registerSW } from "virtual:pwa-register";

interface PwaState {
  /** A new version is downloaded and waiting. */
  needRefresh: boolean;
  /** The browser offered to install the app (Chrome, Edge, Android). */
  canInstall: boolean;
  /** Running as an installed app (home screen / dock). */
  installed: boolean;
}

export const usePwa = create<PwaState>(() => ({
  needRefresh: false,
  canInstall: false,
  installed: window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true,
}));

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
let installEvent: (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null = null;

export function setupPwa() {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  updateSW = registerSW({
    onNeedRefresh: () => usePwa.setState({ needRefresh: true }),
    // Check for a new version every hour while the app is open.
    onRegisteredSW: (_url, reg) => reg && setInterval(() => void reg.update(), 60 * 60 * 1000),
  });
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); // show our own button instead of the browser banner
  installEvent = e as typeof installEvent;
  usePwa.setState({ canInstall: true });
});
window.addEventListener("appinstalled", () => usePwa.setState({ canInstall: false, installed: true }));

export async function installApp() {
  if (!installEvent) return;
  await installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  usePwa.setState({ canInstall: false });
}

export function applyUpdate() {
  void updateSW?.(true);
}

export const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
