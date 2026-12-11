import { useStore } from "../store";
import { ROOT, type View } from "../types";
import { Icon } from "./Icon";
import { openCapture } from "./QuickCapture";
import { useViewCounts } from "./TaskView";

/**
 * Phone navigation: the main pages at thumb reach, with Plant a seed as a
 * round button raised out of the middle of the bar. Everything else (Board,
 * Priority 1, Overdue, trunks) stays in the drawer menu.
 */
export function TabBar() {
  const view = useStore((s) => s.view);
  const zoomId = useStore((s) => s.zoomId);
  const counts = useViewCounts();

  const go = (v: View) => {
    const st = useStore.getState();
    if (v === "outline") st.zoomTo(ROOT);
    else st.setView(v);
    document.querySelector(".main")?.scrollTo({ top: 0 });
  };
  const homeActive = view === "outline" && zoomId === ROOT;

  return (
    <nav className="tabbar" aria-label="Pages">
      <Tab label="Home" icon="home" active={homeActive} onClick={() => go("outline")} />
      <Tab label="Today" icon="sun" active={view === "today"} badge={counts.today} onClick={() => go("today")} />
      <button className="tab-add" aria-label="Plant a seed" onClick={openCapture}>
        <Icon name="plus" size={26} weight="bold" />
      </button>
      <Tab label="This week" icon="calendar" active={view === "week"} badge={counts.week} onClick={() => go("week")} />
      <Tab label="Search" icon="search" active={false} onClick={() => useStore.getState().setSearchOpen(true)} />
    </nav>
  );
}

function Tab(props: { label: string; icon: string; active: boolean; badge?: number; onClick: () => void }) {
  return (
    <button className={`tab${props.active ? " is-active" : ""}`} aria-current={props.active ? "page" : undefined} onClick={props.onClick}>
      <span className="tab-icon">
        <Icon name={props.icon} size={22} weight={props.active ? "regular" : "light"} />
        {props.badge ? <em>{props.badge > 99 ? "99+" : props.badge}</em> : null}
      </span>
      <span className="tab-label">{props.label}</span>
    </button>
  );
}
