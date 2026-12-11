/**
 * Appearance preferences, per device (stored in localStorage, not synced):
 * theme, font and accent color. Applied as data-* attributes on <html>.
 */
import { create } from "zustand";
import "@fontsource-variable/plus-jakarta-sans";

export type Theme = "system" | "light" | "dark" | "cream";
export type Font = "jakarta" | "system";
export type Accent = "theme" | "violet" | "blue" | "green" | "orange" | "pink";

export interface Prefs {
  theme: Theme;
  font: Font;
  accent: Accent;
}

const KEY = "bulet:prefs";
const DEFAULTS: Prefs = { theme: "system", font: "jakarta", accent: "theme" };

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export const usePrefs = create<Prefs>(load);

const dark = window.matchMedia("(prefers-color-scheme: dark)");

function apply({ theme, font, accent }: Prefs) {
  const el = document.documentElement;
  el.dataset.theme = theme === "system" ? (dark.matches ? "dark" : "light") : theme;
  el.dataset.font = font;
  el.dataset.accent = accent;
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  usePrefs.setState({ [key]: value } as Partial<Prefs>);
}

// Apply now (before first paint, avoiding a flash), on change, and when the OS theme flips.
apply(usePrefs.getState());
usePrefs.subscribe((p) => {
  apply(p);
  localStorage.setItem(KEY, JSON.stringify(p));
});
dark.addEventListener("change", () => apply(usePrefs.getState()));
