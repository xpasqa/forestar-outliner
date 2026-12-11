/**
 * Appearance preferences, per device (stored in localStorage, not synced):
 * theme, font, text size and accent color. Applied as data-* attributes on <html>.
 */
import { create } from "zustand";
import "@fontsource-variable/plus-jakarta-sans";

export type Theme = "system" | "light" | "dark" | "cream";
export type Font = "jakarta" | "system";
export type TextSize = "small" | "medium" | "large" | "xlarge";
export type PageWidth = "centered" | "full";
export type SidebarState = "open" | "closed";
export type Accent = "theme" | "violet" | "blue" | "green" | "orange" | "pink";

export interface Prefs {
  theme: Theme;
  font: Font;
  /** Size of outline text. */
  size: TextSize;
  /** Pages in a centered column, or as wide as the window. */
  width: PageWidth;
  accent: Accent;
  /** The home page title (empty = "Forest Space"). */
  spaceTitle: string;
  /** Desktop sidebar shown or collapsed (phones always use the drawer). */
  sidebar: SidebarState;
}

const KEY = "bulet:prefs";
const DEFAULTS: Prefs = { theme: "system", font: "jakarta", size: "medium", width: "full", accent: "theme", sidebar: "open", spaceTitle: "" };

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

export const usePrefs = create<Prefs>(load);

const dark = window.matchMedia("(prefers-color-scheme: dark)");

function apply({ theme, font, size, width, accent, sidebar }: Prefs) {
  const el = document.documentElement;
  el.dataset.theme = theme === "system" ? (dark.matches ? "dark" : "light") : theme;
  el.dataset.font = font;
  el.dataset.size = size;
  el.dataset.width = width;
  el.dataset.accent = accent;
  el.dataset.sidebar = sidebar;
  // Match the phone's status bar / browser chrome to the theme background.
  const bg = getComputedStyle(el).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg || "#fbfaf7");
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

export const DEFAULT_SPACE_TITLE = "Forest Space";
