/** Thin client for the Forestar Go API (same origin; the Vite dev server proxies /api). */
import type { ServerNode } from "./model";

export interface User {
  id: string;
  email: string;
}

export interface Workspace {
  id: string;
  name: string;
  role: "owner" | "editor" | "viewer";
  rev: number;
}

export interface Op {
  id: string;
  node: string;
  ts: string;
  set: Record<string, unknown>;
}

export interface PushResult {
  applied: string[];
  duplicate: string[];
  rejected: { op: string; field?: string; reason: string }[];
  rev: number;
}

export interface Changes {
  nodes: ServerNode[];
  rev: number;
  more: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** fetch failed before any HTTP response: offline, DNS, server down. */
export class NetworkError extends Error {}

const BASE = "/api/v1";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: "same-origin",
      headers: {
        // Required on writes: proves the request comes from our app (CSRF guard).
        "X-Forestar-Client": "web",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new NetworkError((e as Error).message);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error ?? {};
    // A proxy answering 502/503/504 means the API itself is unreachable.
    if (res.status >= 502 && res.status <= 504) throw new NetworkError(`HTTP ${res.status}`);
    throw new ApiError(res.status, err.code ?? "http_" + res.status, err.message ?? res.statusText);
  }
  return data as T;
}

export interface AiSettings {
  configured: boolean;
  baseUrl: string;
  model: string;
  keyHint?: string;
}

export interface AiSettingsInput {
  baseUrl: string;
  model: string;
  /** Empty keeps the saved key. */
  apiKey: string;
}

export const api = {
  me: () => call<{ user: User; workspaces: Workspace[] }>("GET", "/me"),
  signUp: (email: string, password: string) => call<{ user: User }>("POST", "/auth/signup", { email, password }),
  signIn: (email: string, password: string) => call<{ user: User }>("POST", "/auth/login", { email, password }),
  changePassword: (current: string, next: string) => call<void>("POST", "/auth/password", { current, new: next }),
  logout: () => call<void>("POST", "/auth/logout", {}),
  push: (ws: string, ops: Op[]) => call<PushResult>("POST", `/workspaces/${ws}/ops`, { ops }),
  pull: (ws: string, since: number, limit = 1000) =>
    call<Changes>("GET", `/workspaces/${ws}/changes?since=${since}&limit=${limit}`),
  eventsUrl: (ws: string) => `${BASE}/workspaces/${ws}/events`,
  aiSettings: () => call<AiSettings>("GET", "/ai/settings"),
  saveAiSettings: (input: AiSettingsInput) => call<AiSettings>("PUT", "/ai/settings", input),
  deleteAiSettings: () => call<AiSettings>("DELETE", "/ai/settings"),
  vault: () => call<{ configured: boolean; retryIn?: number }>("GET", "/vault"),
  unlockVault: (pin: string) => call<void>("POST", "/vault/unlock", { pin }),
  setVaultPin: (body: { pin: string; current?: string; password?: string }) => call<void>("PUT", "/vault/pin", body),
  testAiSettings: (input: AiSettingsInput) => call<{ ok: boolean; message?: string }>("POST", "/ai/settings/test", input),
};
