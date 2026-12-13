import { inVault } from "../lib/project";
import { useEffect, useRef, useState } from "react";
import { usePrefs } from "../lib/prefs";
import { useStore, useCalmNodes } from "../store";
import { ROOT, VAULT, type View } from "../types";
import { projectColor, projectOf, projectStats } from "../lib/project";
import { Icon } from "./Icon";
import { CollapseButton, closeDrawer, useDrawer } from "./Drawer";
import { SyncBadge } from "./SyncBadge";
import { openCapture } from "./QuickCapture";
import { openSettings } from "./Settings";
import { VIEW_META, useViewCounts } from "./TaskView";

const EMPTY: string[] = [];

export function Sidebar() {
  const view = useStore((s) => s.view);
  const zoomId = useStore((s) => s.zoomId);
  const allTop = useStore((s) => s.nodes[ROOT]?.children ?? EMPTY);
  const top = allTop.filter((id) => id !== VAULT);
  const nodes = useCalmNodes();
  const counts = useViewCounts();
  const drawerOpen = useDrawer((s) => s.open);
  const collapsed = usePrefs((p) => p.sidebar) === "closed";
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!collapsed) setPeek(false);
  }, [collapsed]);
  const hideCompleted = useStore((s) => s.hideCompleted);
  const inVaultNow = useStore((s) => s.view === "outline" && inVault(s.nodes, s.zoomId));

  const go = (v: View) => {
    const st = useStore.getState();
    if (v === "outline") st.zoomTo(ROOT);
    else st.setView(v);
  };

  const views: Exclude<View, "outline" | "home">[] = ["today", "week", "board", "p1", "overdue", "all", "logbook"];

  // Highlight the project that contains whatever is currently zoomed.
  const activeProject = view === "outline" && zoomId !== ROOT ? projectOf(nodes, zoomId)?.id : undefined;
  const isInside = (id: string) => activeProject === id;

  const newProject = () => {
    const st = useStore.getState();
    st.zoomTo(ROOT);
    st.addChild(ROOT);
  };

  return (
    <aside
      className={`sidebar${drawerOpen ? " is-open" : ""}${peek ? " is-peek" : ""}`}
      // Collapsed on desktop: resting on the rail opens the full sidebar over the page.
      onMouseEnter={() => {
        clearTimeout(peekTimer.current);
        if (collapsed) peekTimer.current = setTimeout(() => setPeek(true), 150);
      }}
      onMouseLeave={() => {
        clearTimeout(peekTimer.current);
        setPeek(false);
      }}
      // On phones, picking a page closes the drawer.
      onClickCapture={(e) => (e.target as HTMLElement).closest(".nav button, .search-btn") && closeDrawer()}
    >
      <div className="brand">
        <img className="logo" src="/logo.svg" alt="" width={32} height={32} />
        <span className="brand-name">Forestar</span>
        <CollapseButton />
      </div>

      <button className="search-btn capture-btn" title="Plant a seed (Q)" onClick={openCapture}>
        <Icon name="plus" size={14} />
        <span>Plant a seed</span>
        <kbd>Q</kbd>
      </button>

      <button className="search-btn" title="Search (⌘K)" onClick={() => useStore.getState().setSearchOpen(true)}>
        <Icon name="search" size={14} />
        <span>Search</span>
        <kbd>⌘K</kbd>
      </button>

      <nav className="nav">
        <button title="Home" className={view === "home" ? "is-active" : ""} onClick={() => useStore.getState().setView("home")}>
          <Icon name="home" size={15} />
          <span>Home</span>
        </button>
        <button title="Space" className={view === "outline" && zoomId === ROOT ? "is-active" : ""} onClick={() => go("outline")}>
          <Icon name="section" size={15} />
          <span>Space</span>
        </button>
        {views.map((v) => (
          <button key={v} title={VIEW_META[v].title} className={view === v ? "is-active" : ""} onClick={() => go(v)}>
            <Icon name={VIEW_META[v].icon} size={15} />
            <span>{VIEW_META[v].title}</span>
            {counts[v] > 0 && <em className={v === "overdue" ? "warn" : ""}>{counts[v]}</em>}
          </button>
        ))}
        <button title="Vault" className={inVaultNow ? "is-active" : ""} onClick={() => useStore.getState().openVault()}>
          <Icon name="lock" size={15} />
          <span>Vault</span>
        </button>
        {/* Phones: the top bar holds only the page title, so this toggle lives here. */}
        <button className="nav-leaves" onClick={() => useStore.getState().setHideCompleted(!hideCompleted)}>
          <Icon name={hideCompleted ? "eye" : "eyeOff"} size={15} />
          <span>{hideCompleted ? "Show completed" : "Hide completed"}</span>
        </button>
      </nav>

      <div className="nav-label with-action">
        Trunks
        <button className="label-add" title="New trunk" onClick={newProject}>
          <Icon name="plus" size={13} />
        </button>
      </div>
      <nav className="nav pages">
        {top
          .map((id) => nodes[id])
          .filter((n) => n && !n.ghost && n.text)
          .map((n) => {
            const { total, done } = projectStats(nodes, n.id);
            const open = total - done;
            return (
              <button
                key={n.id}
                title={n.text}
                className={isInside(n.id) ? "is-active" : ""}
                // Right-click (or long-press on Android): the trunk's menu, e.g. its colour.
                onContextMenu={(e) => {
                  e.preventDefault();
                  useStore.getState().openMenu({ id: n.id, x: e.clientX, y: e.clientY });
                }}
                onClick={() => useStore.getState().zoomTo(n.id)}
              >
                <span className="dot" style={{ background: projectColor(n.id, n.color) }} />
                <span>{n.text}</span>
                {open > 0 && <em>{open}</em>}
              </button>
            );
          })}
      </nav>
      <div className="sidebar-foot">
        <SyncBadge />
        <button className="gear" title="Settings (⌘,)" aria-label="Settings" onClick={openSettings}>
          <Icon name="gear" size={15} />
        </button>
      </div>
    </aside>
  );
}
