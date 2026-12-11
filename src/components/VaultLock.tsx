import { useEffect, useState } from "react";
import { useSync } from "../sync/engine";
import { PIN_LENGTH, refreshVault, setVaultPin, unlockVault, useVault, VaultError } from "../lib/vault";
import { Icon } from "./Icon";
import { MenuButton } from "./Drawer";

type Mode = "unlock" | "create" | "confirm" | "forgot";

/** The Vault's door: a 6-digit PIN pad. Also sets the first PIN and resets a forgotten one. */
export function VaultLock() {
  const configured = useVault((s) => s.configured);
  const signedIn = useSync((s) => !!s.user);
  const [mode, setMode] = useState<Mode | null>(null);
  const [pin, setPin] = useState("");
  const [first, setFirst] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void refreshVault();
  }, []);
  const current: Mode = mode ?? (configured ? "unlock" : "create");

  const submit = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      if (current === "unlock") await unlockVault(value);
      else if (current === "create") {
        setFirst(value);
        setMode("confirm");
      } else if (current === "confirm") {
        if (value !== first) throw new VaultError("The PINs don’t match. Try again.");
        await setVaultPin(value);
      } else if (current === "forgot") {
        if (!password) throw new VaultError("Enter your account password first.");
        await setVaultPin(value, { password });
      }
    } catch (e) {
      setError(e instanceof VaultError ? e.message : "Something went wrong.");
      if (current === "confirm") setMode("create");
    } finally {
      setPin("");
      setBusy(false);
    }
  };

  const press = (d: string) => {
    if (busy) return;
    if (d === "back") return setPin((p) => p.slice(0, -1));
    setPin((p) => {
      const next = (p + d).slice(0, PIN_LENGTH);
      if (next.length === PIN_LENGTH) void submit(next);
      return next;
    });
  };

  // Typing digits on a keyboard works too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("back");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Signed in but the PIN status is unknown (offline, server down): don't offer
  // "Choose a PIN" to someone who may already have one.
  if (signedIn && configured === null) {
    return (
      <div className="outline">
        <header className="topbar">
          <MenuButton />
          <span className="crumb-static">
            <Icon name="lock" size={14} /> Vault
          </span>
        </header>
        <div className="vault-lock">
          <div className="vault-badge">
            <Icon name="lock" size={26} />
          </div>
          <h1>Can’t reach the server</h1>
          <p className="vault-lead">The Vault needs a connection to check your PIN.</p>
          <button className="btn-log" onClick={() => void refreshVault()}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  const title = {
    unlock: "Enter your Vault PIN",
    create: "Choose a 6-digit PIN",
    confirm: "Enter the PIN again",
    forgot: "Reset your Vault PIN",
  }[current];
  const lead = {
    unlock: "Your Vault keeps private notes out of sight.",
    create: "The Vault is a private trunk: hidden from Home, search, Today and AI until you enter this PIN.",
    confirm: "Just to be sure.",
    forgot: "Enter your account password, then a new 6-digit PIN. Your Vault notes stay as they are.",
  }[current];

  return (
    <div className="outline">
      <header className="topbar">
        <MenuButton />
        <span className="crumb-static">
          <Icon name="lock" size={14} /> Vault
        </span>
      </header>
      <div className="vault-lock">
        <div className="vault-badge">
          <Icon name="lock" size={26} />
        </div>
        <h1>{title}</h1>
        <p className="vault-lead">{lead}</p>

        {current === "forgot" && (
          <input
            className="vault-password"
            type="password"
            autoComplete="current-password"
            placeholder="Account password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}

        <div className={`vault-dots${error ? " is-error" : ""}`} aria-label={`${pin.length} of ${PIN_LENGTH} digits`}>
          {Array.from({ length: PIN_LENGTH }, (_, i) => (
            <i key={i} className={i < pin.length ? "is-on" : ""} />
          ))}
        </div>
        <p className="vault-error" role="alert">
          {error ?? " "}
        </p>

        <div className="vault-pad">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <button key={d} onClick={() => press(d)} disabled={busy}>
              {d}
            </button>
          ))}
          <span />
          <button onClick={() => press("0")} disabled={busy}>
            0
          </button>
          <button className="vault-back" aria-label="Delete" onClick={() => press("back")} disabled={busy || !pin}>
            ⌫
          </button>
        </div>

        <p className="vault-foot">
          {current === "unlock" && signedIn && (
            <button className="link" onClick={() => (setMode("forgot"), setError(null), setPin(""))}>
              Forgot PIN?
            </button>
          )}
          {current === "forgot" && (
            <button className="link" onClick={() => (setMode(null), setError(null), setPin(""))}>
              Back
            </button>
          )}
          {current === "create" && !signedIn && <span>This PIN is kept on this device. Sign in to use one PIN everywhere.</span>}
        </p>
      </div>
    </div>
  );
}
