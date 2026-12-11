import { create } from "zustand";
import { Icon } from "./Icon";

/** On phones the sidebar is a drawer, opened from the menu button in the top bar. */
export const useDrawer = create<{ open: boolean }>(() => ({ open: false }));
export const closeDrawer = () => useDrawer.setState({ open: false });

export function MenuButton() {
  return (
    <button className="menu-btn" aria-label="Open menu" onClick={() => useDrawer.setState({ open: true })}>
      <Icon name="menu" size={18} />
    </button>
  );
}

export function DrawerBackdrop() {
  const open = useDrawer((s) => s.open);
  return open ? <div className="drawer-backdrop" onClick={closeDrawer} /> : null;
}
