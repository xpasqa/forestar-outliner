import { create } from "zustand";
import { setPref, usePrefs } from "../lib/prefs";
import { Icon } from "./Icon";

/**
 * Sidebar visibility. Phones: a slide-in drawer (closed by default).
 * Desktop: a column you can collapse; the choice is remembered on this device.
 */
export const useDrawer = create<{ open: boolean }>(() => ({ open: false }));
export const closeDrawer = () => useDrawer.setState({ open: false });

const isPhone = () => window.matchMedia("(max-width: 640px)").matches;

export function toggleSidebar() {
  if (isPhone()) useDrawer.setState((s) => ({ open: !s.open }));
  else setPref("sidebar", usePrefs.getState().sidebar === "open" ? "closed" : "open");
}

/** Shown in the top bar when the sidebar is hidden (always on phones). */
export function MenuButton() {
  return (
    <button className="menu-btn" aria-label="Show sidebar" title="Show sidebar (⌘\)" onClick={toggleSidebar}>
      <Icon name="menu" size={18} />
    </button>
  );
}

/** In the sidebar header: shrink it to an icon rail, or expand it again. */
export function CollapseButton() {
  const open = usePrefs((p) => p.sidebar) === "open";
  const label = open ? "Collapse sidebar" : "Expand sidebar";
  return (
    <button className="collapse-btn" aria-label={label} title={`${label} (⌘\\)`} onClick={toggleSidebar}>
      <Icon name="panel" size={16} />
    </button>
  );
}

export function DrawerBackdrop() {
  const open = useDrawer((s) => s.open);
  return open ? <div className="drawer-backdrop" onClick={closeDrawer} /> : null;
}
