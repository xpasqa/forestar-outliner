import { useState, type FormEvent } from "react";
import { api, ApiError, NetworkError } from "../sync/api";
import { announceSignIn, closeLogin, connect, useSync } from "../sync/engine";

/** Sign in or create an account with email + password. */
export function Login() {
  const lastError = useSync((s) => s.lastError);
  const expired = useSync((s) => s.status === "login");
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === "signup" && password.length < 8) {
      setError("Use a password of at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signup") await api.signUp(email, password);
      else await api.signIn(email, password);
      announceSignIn();
      await connect();
    } catch (err) {
      if (err instanceof NetworkError) setError("Can't reach the server. Check your connection and try again.");
      else if (err instanceof ApiError) {
        setError(err.message);
        if (err.code === "email_taken") setMode("signin");
      } else setError("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const signup = mode === "signup";

  return (
    <div className="login" onMouseDown={(e) => e.target === e.currentTarget && closeLogin()}>
      <div className="login-card" role="dialog" aria-modal="true" aria-label={signup ? "Create account" : "Sign in"}>
        <button className="login-close" aria-label="Close" onClick={closeLogin}>
          ×
        </button>
        <div className="brand login-brand">
          <img className="logo" src="/logo.svg" alt="" width={22} height={22} />
          Forestar
        </div>
        <p className="tagline">Grow your forest of knowledge</p>

        <form onSubmit={submit}>
          <h1>{expired ? "Sign in again" : signup ? "Create your account" : "Sign in to sync"}</h1>
          <p className="login-lead">
            {expired
              ? "Your session ended. Your outline is still on this device; sign in to keep it in sync."
              : signup
                ? "Everything you wrote on this device comes with you, and syncs to your phone, browser and desktop."
                : "Keep your outline on your phone, browser and desktop."}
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
          <label className="field">
            <span className="field-row">
              Password
              <button type="button" className="link" onClick={() => setShow((s) => !s)}>
                {show ? "Hide" : "Show"}
              </button>
            </span>
            <input
              type={show ? "text" : "password"}
              required
              minLength={signup ? 8 : undefined}
              autoComplete={signup ? "new-password" : "current-password"}
              placeholder={signup ? "At least 8 characters" : ""}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {(error || lastError) && <p className="login-error">{error ?? lastError}</p>}

          <div className="login-actions">
            <button className="btn primary" type="submit" disabled={busy || !email || !password}>
              {busy ? (signup ? "Creating…" : "Signing in…") : signup ? "Create account" : "Sign in"}
            </button>
            <p className="login-switch">
              {signup ? "Already have an account?" : "New to Forestar?"}{" "}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setMode(signup ? "signin" : "signup");
                  setError(null);
                }}
              >
                {signup ? "Sign in" : "Create an account"}
              </button>
            </p>
            <button type="button" className="btn ghost" onClick={closeLogin}>
              {expired ? "Keep working offline" : "Not now"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
