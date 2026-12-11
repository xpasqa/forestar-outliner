/**
 * Vault: one trunk (id VAULT) kept out of sight until the Vault PIN is entered.
 *
 * This is a view lock, not encryption: the Vault's bullets sync like any other
 * (end-to-end encryption is planned, see the repo issues). Signed in, the PIN
 * is checked by the server (hashed, wrong tries limited, resettable with the
 * account password). On this device only (no account), a salted PBKDF2 hash
 * is kept in localStorage.
 */
import { create } from "zustand";
import { api, ApiError } from "../sync/api";
import { useSync } from "../sync/engine";
export { inVault } from "./project";

export const PIN_LENGTH = 6;
const AUTO_LOCK_MS = 5 * 60 * 1000;
const LOCAL_KEY = "forestar:vault-pin";

interface VaultState {
  open: boolean;
  /** Whether a PIN exists (null until known). */
  configured: boolean | null;
}

export const useVault = create<VaultState>(() => ({ open: false, configured: null }));

const signedIn = () => !!useSync.getState().user;

export class VaultError extends Error {}

/** Learn whether a PIN is set (server when signed in, this device otherwise). */
export async function refreshVault(): Promise<void> {
  if (!signedIn()) {
    useVault.setState({ configured: !!localStorage.getItem(LOCAL_KEY) });
    return;
  }
  try {
    const s = await api.vault();
    useVault.setState({ configured: s.configured });
  } catch {
    useVault.setState({ configured: null });
  }
}

export async function unlockVault(pin: string): Promise<void> {
  if (!signedIn()) {
    const saved = localStorage.getItem(LOCAL_KEY);
    if (!saved || !(await checkLocal(pin, saved))) throw new VaultError("Wrong PIN");
  } else {
    try {
      await api.unlockVault(pin);
    } catch (e) {
      throw new VaultError(e instanceof ApiError ? e.message : "Can't reach the server. The Vault needs a connection to open.");
    }
  }
  useVault.setState({ open: true });
  touchVault();
}

/** Set the first PIN, change it (current PIN) or reset it (account password). */
export async function setVaultPin(pin: string, proof: { current?: string; password?: string } = {}): Promise<void> {
  if (!signedIn()) {
    const saved = localStorage.getItem(LOCAL_KEY);
    if (saved && !(await checkLocal(proof.current ?? "", saved))) throw new VaultError("Wrong current PIN");
    localStorage.setItem(LOCAL_KEY, await hashLocal(pin));
  } else {
    try {
      await api.setVaultPin({ pin, ...proof });
    } catch (e) {
      throw new VaultError(e instanceof ApiError ? e.message : "Can't reach the server");
    }
  }
  useVault.setState({ configured: true, open: true });
  touchVault();
}

let idleTimer: ReturnType<typeof setTimeout> | undefined;

export function lockVault(): void {
  clearTimeout(idleTimer);
  if (useVault.getState().open) useVault.setState({ open: false });
}

/** Push back the auto-lock while the Vault is in use. */
export function touchVault(): void {
  if (!useVault.getState().open) return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(lockVault, AUTO_LOCK_MS);
}

// Any use of the app while the Vault is open pushes back the auto-lock.
for (const ev of ["keydown", "pointerdown"]) document.addEventListener(ev, () => touchVault(), { passive: true });

// Lock when the app goes to the background or the account changes.
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && lockVault());
useSync.subscribe((s, prev) => {
  if (s.user?.id !== prev.user?.id) {
    lockVault();
    void refreshVault();
  }
});

// ── This-device PIN (no account): salted PBKDF2-SHA256 ──

const enc = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>;

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 310_000 }, key, 256);
}

async function hashLocal(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${b64(salt)}.${b64(await derive(pin, salt))}`;
}

async function checkLocal(pin: string, saved: string): Promise<boolean> {
  const [salt, want] = saved.split(".");
  if (!salt || !want) return false;
  return b64(await derive(pin, unb64(salt))) === want;
}
