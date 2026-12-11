import { TabBar } from "./components/TabBar";
import { MobileToolbar } from "./components/MobileToolbar";
import { useEffect } from "react";
import { useStore } from "./store";
import { Sidebar } from "./components/Sidebar";
import { Outline } from "./components/Outline";
import { TaskView } from "./components/TaskView";
import { Board } from "./components/Board";
import { CommandMenu } from "./components/CommandMenu";
import { SearchPalette } from "./components/SearchPalette";
import { Login } from "./components/Login";
import { QuickCapture, openCapture } from "./components/QuickCapture";
import { Icon } from "./components/Icon";
import { Settings, openSettings } from "./components/Settings";
import { DrawerBackdrop, toggleSidebar } from "./components/Drawer";
import { UpdateToast } from "./components/UpdateToast";
import { useSync } from "./sync/engine";
import "./App.css";

export default function App() {
  const view = useStore((s) => s.view);
  const status = useSync((s) => s.status);
  const showLogin = useSync((s) => s.status === "login" || s.loginOpen);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      // Search works everywhere, including while editing a bullet.
      if (mod && (key === "k" || key === "f")) {
        e.preventDefault();
        const st = useStore.getState();
        st.setSearchOpen(!st.searchOpen);
        return;
      }
      // ⌘\ shows / hides the sidebar.
      if (mod && e.key === "\\") {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      // ⌘, opens settings (the usual Mac shortcut).
      if (mod && key === ",") {
        e.preventDefault();
        openSettings();
        return;
      }
      // Undo/redo when focus is outside the editor.
      const target = e.target as HTMLElement;
      if (target.closest("textarea, input")) return;
      // Q: plant a seed (quick add), when not typing somewhere.
      if (!mod && !e.altKey && key === "q") {
        e.preventDefault();
        openCapture();
        return;
      }
      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) useStore.getState().redo();
        else useStore.getState().undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (status === "loading") return <div className="splash" />;

  return (
    <div className="app">
      <Sidebar />
      <DrawerBackdrop />
      <main className="main">{view === "outline" ? <Outline /> : view === "board" ? <Board /> : <TaskView view={view} />}</main>
      <CommandMenu />
      <SearchPalette />
      <QuickCapture />
      <MobileToolbar />
      <TabBar />
      <Settings />
      <UpdateToast />
      <button className="fab" aria-label="Plant a seed (Q)" title="Plant a seed (Q)" onClick={openCapture}>
        <Icon name="plus" size={22} />
      </button>
      {showLogin && <Login />}
    </div>
  );
}
