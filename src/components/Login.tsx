import { useState, type FormEvent } from "react";
import { api, ApiError, NetworkError } from "../sync/api";
import { closeLogin, connect, useSync } from "../sync/engine";

/** Passwordless sign-in: enter email, click the link we send. */
export function Login() {
  const lastError = useSync((s) => s.lastError);
  const expired = useSync((s) => s.status === "login");
  const [email, setEmail] = useState("");
  const [stage, setStage] = useState<"form" | "sending" | "sent">("form");
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStage("sending");
    try {
      await api.requestLogin(email);
      setStage("sent");
    } catch (err) {
      setStage("form");
      if (err instanceof NetworkError) setError("Can't reach the server. Check your connection and try again.");
      else if (err instanceof ApiError) setError(err.message);
      else setError("Something went wrong. Try again.");
    }
  };

  return (
    <div className="login" onMouseDown={(e) => e.target === e.currentTarget && closeLogin()}>
      <div className="login-card" role="dialog" aria-modal="true" aria-label="Sign in">
        <button className="login-close" aria-label="Close" onClick={closeLogin}>
          ×
        </button>
        <div className="brand login-brand">
          <img className="logo" src="/logo.svg" alt="" width={22} height={22} />
          Forestar
        </div>
        <p className="tagline">
          Grow your forest of knowledge
        </p>

        {stage === "sent" ? (
          <>
            <h1>Check your email</h1>
            <p className="login-lead">
              We sent a sign-in link to <strong>{email}</strong>. Open it on this device; this page continues by itself.
            </p>
            {import.meta.env.DEV && (
              <p className="login-hint">
                Development: the link is printed in <code>docker compose logs api</code>.
              </p>
            )}
            <div className="login-actions">
              <button className="btn" onClick={() => void connect()}>
                I've opened the link
              </button>
              <button className="btn ghost" onClick={() => setStage("form")}>
                Use a different email
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submit}>
            <h1>{expired ? "Sign in again" : "Sign in to sync"}</h1>
            <p className="login-lead">
              {expired
                ? "Your session ended. Your outline is still on this device; sign in to keep it in sync."
                : "Keep your outline on your phone, browser and desktop. Everything you wrote here comes with you."}
            </p>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                autoFocus
                required
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            {(error || lastError) && <p className="login-error">{error ?? lastError}</p>}
            <div className="login-actions">
              <button className="btn primary" type="submit" disabled={stage === "sending" || !email}>
                {stage === "sending" ? "Sending…" : "Email me a sign-in link"}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={closeLogin}
              >
                {expired ? "Keep working offline" : "Not now"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
