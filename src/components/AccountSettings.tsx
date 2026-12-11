import { useState } from "react";
import { api, ApiError, NetworkError } from "../sync/api";
import { signOut, useSync } from "../sync/engine";

/** Signed-in account: change password, sign out. */
export function AccountSettings() {
  const user = useSync((s) => s.user);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  if (!user) return null;

  const save = async () => {
    if (next.length < 8) {
      setStatus({ ok: false, text: "Use a password of at least 8 characters." });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setOpen(false);
      setStatus({ ok: true, text: "Password changed. Other devices were signed out." });
    } catch (e) {
      setStatus({
        ok: false,
        text: e instanceof ApiError ? e.message : e instanceof NetworkError ? "Can't reach the server." : "Something went wrong.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="account">
      <p className="account-email">
        Signed in as <b>{user.email}</b>
      </p>
      {open ? (
        <div className="ai-key">
          <label className="field">
            <span>Current password</span>
            <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <label className="field">
            <span>New password</span>
            <input
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          </label>
          <div className="ai-key-actions">
            <button className="btn primary small" disabled={busy || !current || !next} onClick={() => void save()}>
              {busy ? "Saving…" : "Change password"}
            </button>
            <button className="btn small" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="ai-key-actions">
          <button className="btn small" onClick={() => setOpen(true)}>
            Change password
          </button>
          <button className="link danger" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      )}
      {status && <p className={`ai-key-status ${status.ok ? "ok" : "error"}`}>{status.text}</p>}
    </div>
  );
}
