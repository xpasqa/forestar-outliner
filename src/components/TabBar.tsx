import { useStore } from "../store";
import { ROOT } from "../types";
import { useDrawer } from "./Drawer";
import { Icon } from "./Icon";
import { openCapture } from "./QuickCapture";

/**
 * Phone navigation at thumb reach, icons only:
 * menu (drawer) · back (up one level) · plant a seed · today · search.
 */
export function TabBar() {
  const view = useStore((s) => s.view);
  const zoomId = useStore((s) => s.zoomId);
  const parentId = useStore((s) => s.nodes[s.zoomId]?.parentId ?? null);
  const drawerOpen = useDrawer((s) => s.open);

  const atHome = view === "outline" && zoomId === ROOT;
  const back = () => {
    const st = useStore.getState();
    if (view !== "outline") st.zoomTo(ROOT);
    else if (zoomId !== ROOT) {
      st.zoomTo(parentId ?? ROOT);
      st.requestFocus(zoomId, "end");
    }
  };

  return (
    <nav className="tabbar" aria-label="Navigation">
      <Tab label="Menu" icon="menu" active={drawerOpen} onClick={() => useDrawer.setState({ open: !drawerOpen })} />
      <Tab label="Back" icon="back" disabled={atHome} onClick={back} />
      <Tab label="Plant a seed" icon="plus" onClick={openCapture} />
      <Tab label="Today" icon="calendar" active={view === "today"} onClick={() => useStore.getState().setView("today")} />
      <Tab label="Search" icon="search" onClick={() => useStore.getState().setSearchOpen(true)} />
    </nav>
  );
}

function Tab(props: { label: string; icon: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      className={`tab${props.active ? " is-active" : ""}`}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.active || undefined}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon name={props.icon} size={25} />
    </button>
  );
}
