import { useState } from "react";
import { connect, describe, openLogin, signOut, useSync } from "../sync/engine";

/** Sidebar footer: where your data is and whether it is saved. */
export function SyncBadge() {
  const status = useSync((s) => s.status);
  const user = useSync((s) => s.user);
  useSync((s) => s.pending); // re-render when the queue changes
  const [open, setOpen] = useState(false);

  const tone = status === "synced" ? "ok" : status === "syncing" ? "busy" : status === "local" ? "idle" : "warn";
  const label =
    status === "synced" ? "Synced" : status === "syncing" ? "Syncing" : status === "offline" ? "Offline" : status === "local" ? "On this device" : "Sync issue";

  return (
    <div className="sync">
      <button className="sync-btn" title={describe()} onClick={() => (user ? setOpen((o) => !o) : openLogin())}>
        <span className="sync-avatar" aria-hidden>
          {user ? user.email.charAt(0).toUpperCase() : "·"}
          <span className={`sync-dot ${tone}`} />
        </span>
        <span className="sync-text">
          {user ? <span className="sync-user">{user.email}</span> : <span className="sync-user sync-cta">Sign in to sync</span>}
          <span className="sync-label">{label}</span>
        </span>
      </button>
      {open && (
        <div className="sync-menu">
          <p>{describe()}</p>
          {user ? (
            <button onClick={() => void signOut()}>Sign out</button>
          ) : (
            <button onClick={openLogin}>Sign in to sync</button>
          )}
          {(status === "offline" || status === "error") && <button onClick={() => void connect()}>Retry now</button>}
        </div>
      )}
    </div>
  );
}
