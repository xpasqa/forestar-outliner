/**
 * Sync engine: keeps the outline in IndexedDB and in step with the server.
 *
 *   store change ──diff──▶ outbox (IndexedDB) ──push──▶ server
 *   server ──SSE "rev"──▶ pull ──applyServer──▶ store
 *
 * Works offline: edits queue in the outbox and go out when the server is back.
 * Only one tab per browser (the leader, via Web Locks) writes the shared
 * IndexedDB state; other tabs sync with the server directly.
 */
import { create } from "zustand";
import { ROOT, type Nodes } from "../types";
import { emptyTree, seed, useStore } from "../store";
import { loadState } from "../lib/storage";
import { api, ApiError, NetworkError, type Op, type User, type Workspace } from "./api";
import { idb } from "./idb";
import { makeClock, randomId, type Clock } from "./hlc";
import { applyServer, diff, FIELDS, type Field, type Mirror, type ServerNode } from "./model";

export type SyncStatus = "loading" | "local" | "login" | "syncing" | "synced" | "offline" | "error";

interface SyncUi {
  status: SyncStatus;
  user: User | null;
  workspace: Workspace | null;
  pending: number;
  lastError: string | null;
  /** The sign-in dialog is open (the app stays usable behind it). */
  loginOpen: boolean;
}

/** UI-facing sync state (status badge, login screen). */
export const useSync = create<SyncUi>(() => ({
  status: "loading",
  user: null,
  workspace: null,
  pending: 0,
  lastError: null,
  loginOpen: false,
}));

interface Persisted {
  /** "local": this device chose to work without an account. */
  mode: "local" | "synced" | null;
  ws: string | null;
  cursor: number;
  mirror: Mirror;
  outbox: Op[];
  deviceId: string;
  /** The outline was edited on this device before signing in (so it is worth keeping). */
  localEdited?: boolean;
}

const MAX_BATCH = 500;
const DIFF_DELAY = 1000;
/** Edits are recorded (and saved on the device) right away, but sent to the
 *  server at most this often, so typing does not mean a request every second.
 *  Leaving the page or backgrounding the app sends them immediately. */
const PUSH_INTERVAL = 30_000;
const SAVE_DELAY = 1500;

let state: Persisted = { mode: null, ws: null, cursor: 0, mirror: {}, outbox: [], deviceId: randomId(8) };
let clock: Clock;
/** node id → field → id of the outbox op carrying our unacknowledged value. */
const pending = new Map<string, Map<Field, string>>();
const inflight = new Set<string>();
let isLeader = typeof navigator === "undefined" || !navigator.locks;
let events: EventSource | null = null;
let pushing = false;
let pulling = false;
let pullAgain = false;
let retryDelay = 1000;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let diffTimer: ReturnType<typeof setTimeout> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let storeSaveTimer: ReturnType<typeof setTimeout> | undefined;
let unsubscribe: (() => void) | null = null;

const ui = (patch: Partial<SyncUi>) => useSync.setState(patch);
const syncing = () => state.mode === "synced" && !!state.ws;

// ───────────────────────── startup ─────────────────────────

/** Load local data, then connect. Call once before rendering the app. */
export async function bootstrap(): Promise<void> {
  claimLeadership();

  const [saved, savedStore] = await Promise.all([
    idb.get<Persisted>("sync").catch(() => undefined),
    idb.get<{ nodes: Nodes; hideCompleted: boolean }>("store").catch(() => undefined),
  ]);
  if (saved) state = { ...state, ...saved };
  // Each tab gets its own clock id so two tabs never produce identical timestamps.
  clock = makeClock(`${state.deviceId}-${randomId(4)}`);

  const legacy = savedStore ? null : loadState(); // pre-IndexedDB versions used localStorage
  const local = savedStore ?? legacy ?? { ...seed(), hideCompleted: false };
  useStore.getState().hydrate(local.nodes, local.hideCompleted);
  rebuildPending();

  unsubscribe?.();
  unsubscribe = useStore.subscribe((s, prev) => {
    if (s.nodes === prev.nodes && s.hideCompleted === prev.hideCompleted) return;
    scheduleStoreSave();
    if (s.nodes !== prev.nodes && syncing()) scheduleDiff();
    else if (s.nodes !== prev.nodes && !state.localEdited) {
      state.localEdited = true;
      void saveSync();
    }
  });

  window.addEventListener("online", () => kick());
  window.addEventListener("focus", () => syncing() && void pull());
  window.addEventListener("pagehide", () => {
    pushNow();
    void flushSaves();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    pushNow();
    void flushSaves();
  });

  // A sign-in completed in another tab: connect here too.
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel("bulet");
    channel.onmessage = (e) => {
      if (e.data === "signed-in") void connect();
      if (e.data === "signed-out") void forgetAccount();
    };
  }

  await connect();
}

let channel: BroadcastChannel | null = null;

/** Keep the local copy but stop asking to sign in for now (expired session). */
export function dismissLogin() {
  ui({ status: state.mode === "synced" ? "offline" : "local", lastError: null });
}

function claimLeadership() {
  if (!navigator.locks) return;
  // Held for the life of the tab; the next tab takes over when this one closes.
  void navigator.locks.request("bulet-leader", () => {
    isLeader = true;
    return new Promise<void>(() => {});
  });
}

/** Tell other tabs a sign-in happened, so they connect too. */
export function announceSignIn() {
  channel?.postMessage("signed-in");
}

/** Ask the server who we are and start syncing, or show login / local mode. */
export async function connect(): Promise<void> {
  ui({ status: "syncing" });
  let me: { user: User; workspaces: Workspace[] };
  try {
    me = await api.me();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      stopRealtime();
      // Not signed in: just work locally. Only an expired sync session asks to sign in.
      ui({ status: state.mode === "synced" ? "login" : "local", user: null, workspace: null });
      return;
    }
    // Server unreachable: keep working offline if we have synced before.
    ui({ status: state.mode === "synced" ? "offline" : "local", lastError: null });
    if (state.mode === "synced") scheduleRetry();
    return;
  }

  let ws = me.workspaces[0];
  ui({ user: me.user, workspace: ws, loginOpen: false });
  if (state.ws !== ws.id || state.mode !== "synced") {
    // One tab at a time: the first uploads into an empty workspace, the others
    // then see it is no longer empty and take the server copy instead.
    await withLock("bulet-bind", async () => {
      try {
        ws = (await api.me()).workspaces.find((w) => w.id === ws.id) ?? ws;
      } catch {
        /* use what we have */
      }
      await bind(ws);
      if (ws.rev === 0) await uploadAll();
    });
  }
  startRealtime();
  // Pull first so local-only bullets are added after the server's, not mixed in.
  await pull();
  scheduleDiff(0);
  kick();
}

/**
 * Attach this device to a workspace. An empty server workspace receives the
 * local tree; otherwise the server copy wins and local data is backed up first.
 */
async function bind(ws: Workspace) {
  const nodes = useStore.getState().nodes;
  const hasLocal = Object.keys(nodes).length > 1;
  // Server already has data: keep local bullets only if they were written here
  // (they get added to the account). An untouched welcome outline is replaced.
  if (ws.rev > 0 && hasLocal && !state.localEdited) {
    await idb.set(`backup:${Date.now()}`, { nodes, reason: "replaced by server copy on sign-in" });
    useStore.getState().hydrate(emptyTree());
  }
  state = { ...state, mode: "synced", ws: ws.id, cursor: 0, mirror: {}, outbox: [], localEdited: false };
  pending.clear();
  inflight.clear();
  await saveSync(true);
}

export function openLogin() {
  ui({ loginOpen: true });
}

export function closeLogin() {
  if (useSync.getState().status === "login") dismissLogin();
  ui({ loginOpen: false });
}

async function withLock(name: string, fn: () => Promise<void>) {
  if (!navigator.locks) return fn();
  await navigator.locks.request(name, fn);
}

/** Send the whole local tree and wait until the server has it. */
async function uploadAll() {
  runDiff();
  while (state.outbox.length) {
    const before = state.outbox.length;
    await push();
    const s = useSync.getState().status;
    if (s === "offline" || s === "error" || s === "login" || state.outbox.length >= before) break;
  }
}

export function continueWithoutAccount() {
  state.mode = "local";
  void saveSync(true);
  ui({ status: "local" });
}

export async function signOut() {
  // Edits wait up to PUSH_INTERVAL before being sent: send them first.
  try {
    clearTimeout(diffTimer);
    runDiff();
    clearTimeout(pushTimer);
    pushTimer = undefined;
    if (syncing() && state.outbox.length) await push();
  } catch {
    /* offline: they stay on this device */
  }
  try {
    await api.logout();
  } catch {
    /* offline: the session cookie is cleared server-side next time */
  }
  await forgetAccount();
  channel?.postMessage("signed-out");
}

/** Keep the outline on this device but forget the server binding (all tabs). */
async function forgetAccount() {
  stopRealtime();
  clearTimeout(retryTimer);
  state = { ...state, mode: null, ws: null, cursor: 0, mirror: {}, outbox: [], localEdited: false };
  pending.clear();
  inflight.clear();
  // Written even from a non-leader tab: signing out must stick after a reload.
  await idb.set("sync", state);
  ui({ status: "local", user: null, workspace: null, pending: 0, lastError: null, loginOpen: false });
}

// ───────────────────────── local → server ─────────────────────────

function scheduleDiff(delay = DIFF_DELAY) {
  clearTimeout(diffTimer);
  diffTimer = setTimeout(runDiff, delay);
}

function runDiff() {
  if (!syncing()) return;
  const changes = diff(useStore.getState().nodes, state.mirror);
  if (!changes.length) return;
  for (const c of changes) enqueue(c.id, c.set);
  ui({ pending: state.outbox.length });
  void saveSync();
  schedulePush();
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;

/** Send queued edits within PUSH_INTERVAL; more edits meanwhile join the same send. */
function schedulePush() {
  if (pushTimer !== undefined) return;
  pushTimer = setTimeout(() => {
    pushTimer = undefined;
    kick();
  }, PUSH_INTERVAL);
}

/** Send now: the page is going away or into the background. */
function pushNow() {
  clearTimeout(diffTimer);
  runDiff();
  clearTimeout(pushTimer);
  pushTimer = undefined;
  kick();
}

/** Add a change to the outbox, merging into a queued op for the same node when safe. */
function enqueue(node: string, set: Record<string, unknown>) {
  const ts = clock.next();
  const last = state.outbox[state.outbox.length - 1];
  // Plain field edits (typing) merge into the node's queued op. Structural
  // changes merge only at the tail, so creates still precede their children.
  const structural = "position" in set || "deleted" in set;
  let target: Op | undefined;
  if (!structural) {
    for (let i = state.outbox.length - 1; i >= 0; i--) {
      if (state.outbox[i].node === node) {
        if (!inflight.has(state.outbox[i].id)) target = state.outbox[i];
        break;
      }
    }
  } else if (last && last.node === node && !inflight.has(last.id)) {
    target = last;
  }

  let op: Op;
  if (target) {
    Object.assign(target.set, set);
    target.ts = ts;
    op = target;
  } else {
    op = { id: randomId(16), node, ts, set: { ...set } };
    state.outbox.push(op);
  }
  let fields = pending.get(node);
  if (!fields) pending.set(node, (fields = new Map()));
  for (const k of Object.keys(set)) if (k !== "deleted") fields.set(k as Field, op.id);
}

function rebuildPending() {
  pending.clear();
  for (const op of state.outbox) {
    let fields = pending.get(op.node);
    if (!fields) pending.set(op.node, (fields = new Map()));
    for (const k of Object.keys(op.set)) if (k !== "deleted") fields.set(k as Field, op.id);
  }
}

/** Push queued ops if possible. */
function kick() {
  if (!syncing() || pushing || !state.outbox.length) return;
  void push();
}

let pushPromise: Promise<void> | null = null;

/** Send one batch. Concurrent callers share the batch already in flight. */
function push(): Promise<void> {
  if (pushPromise) return pushPromise;
  pushPromise = pushBatch().finally(() => {
    pushPromise = null;
    const s = useSync.getState().status;
    if (state.outbox.length && s !== "offline" && s !== "login" && s !== "error") kick();
    else settle();
  });
  return pushPromise;
}

async function pushBatch() {
  pushing = true;
  const batch = state.outbox.slice(0, MAX_BATCH);
  batch.forEach((op) => inflight.add(op.id));
  ui({ status: "syncing" });
  try {
    const res = await api.push(state.ws!, batch);
    const done = new Set([...res.applied, ...res.duplicate, ...res.rejected.map((r) => r.op)]);
    state.outbox = state.outbox.filter((op) => !done.has(op.id));
    for (const [node, fields] of pending) {
      for (const [f, opId] of fields) if (done.has(opId)) fields.delete(f);
      if (!fields.size) pending.delete(node);
    }
    if (res.rejected.length) {
      console.warn("sync: server rejected changes", res.rejected);
      // Our view disagrees with the server's for those nodes: refetch everything.
      state.cursor = 0;
    }
    retryDelay = 1000;
    ui({ pending: state.outbox.length, lastError: null });
    await saveSync();
    if (res.rev > state.cursor) void pull();
  } catch (e) {
    handleError(e);
  } finally {
    batch.forEach((op) => inflight.delete(op.id));
    pushing = false;
  }
}

// ───────────────────────── server → local ─────────────────────────

async function pull(): Promise<void> {
  if (!syncing()) return;
  if (pulling) {
    pullAgain = true;
    return;
  }
  pulling = true;
  try {
    do {
      pullAgain = false;
      const rows: ServerNode[] = [];
      let cursor = state.cursor;
      const full = cursor === 0;
      for (;;) {
        const page = await api.pull(state.ws!, cursor);
        rows.push(...page.nodes);
        cursor = page.rev;
        if (!page.more) break;
      }
      if (rows.length || full) {
        const isPending = (id: string, f: Field) => pending.get(id)?.has(f) ?? false;
        useStore.getState().applyRemote((nodes) => {
          if (full) dropUnknown(nodes, rows);
          applyServer(nodes, state.mirror, rows, { isPending });
        });
      }
      state.cursor = cursor;
      await saveSync();
    } while (pullAgain);
    retryDelay = 1000;
    ui({ lastError: null });
  } catch (e) {
    handleError(e);
  } finally {
    pulling = false;
    settle();
  }
}

/**
 * On a full refetch, the server's rows are the whole truth: forget mirror
 * entries the server no longer has (deleted elsewhere while we were away).
 */
function dropUnknown(nodes: Nodes, rows: ServerNode[]) {
  const live = new Set(rows.map((r) => r.id));
  for (const id of Object.keys(state.mirror)) {
    if (live.has(id) || pending.has(id)) continue;
    delete state.mirror[id];
    const n = nodes[id];
    if (n?.parentId && nodes[n.parentId]) {
      const sib = nodes[n.parentId].children;
      const i = sib.indexOf(id);
      if (i >= 0) sib.splice(i, 1);
    }
    delete nodes[id];
  }
}

/** Server pings every 25 s; silence for this long means the stream is dead. */
const STREAM_TIMEOUT = 45_000;
let watchdog: ReturnType<typeof setTimeout> | undefined;

function startRealtime() {
  stopRealtime();
  if (!state.ws) return;
  const es = new EventSource(api.eventsUrl(state.ws), { withCredentials: true });
  events = es;

  const alive = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      // No rev and no ping: a proxy may be holding a dead connection open.
      if (events !== es) return;
      console.warn("sync: realtime stream silent, reconnecting");
      startRealtime();
      void pull();
    }, STREAM_TIMEOUT);
    // Hearing from the server means we are online again.
    if (useSync.getState().status === "offline") {
      ui({ status: "syncing" });
      retryDelay = 1000;
      kick();
      settle();
    }
  };

  es.onopen = () => {
    alive();
    void pull(); // catch up on anything missed while disconnected
  };
  es.addEventListener("ping", alive);
  es.addEventListener("rev", (e) => {
    alive();
    const rev = JSON.parse((e as MessageEvent).data).rev as number;
    if (rev > state.cursor) void pull();
  });
  es.onerror = () => {
    if (events !== es) return;
    // EventSource retries by itself while CONNECTING. CLOSED means it gave up
    // (e.g. 401 or a proxy error page): re-check the session, then reconnect.
    if (es.readyState === EventSource.CLOSED) {
      stopRealtime();
      ui({ status: "offline" });
      scheduleRetry();
    }
  };
}

function stopRealtime() {
  clearTimeout(watchdog);
  events?.close();
  events = null;
}

// ───────────────────────── status, errors, persistence ─────────────────────────

function settle() {
  if (!syncing()) return;
  const s = useSync.getState().status;
  if (s === "login" || s === "offline" || s === "error") return;
  ui({ status: pushing || pulling || state.outbox.length ? "syncing" : "synced", pending: state.outbox.length });
}

function handleError(e: unknown) {
  if (e instanceof ApiError && e.status === 401) {
    stopRealtime();
    ui({ status: "login", lastError: "Your session ended. Sign in again to keep syncing." });
    return;
  }
  if (e instanceof NetworkError) {
    ui({ status: "offline" });
  } else {
    console.error("sync error", e);
    ui({ status: "error", lastError: e instanceof Error ? e.message : String(e) });
  }
  scheduleRetry();
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(async () => {
    ui({ status: "syncing" });
    if (!events) {
      await connect(); // re-checks the session and restarts the stream
      return;
    }
    await pull();
    kick();
    settle();
  }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30_000);
}

async function saveSync(now = false) {
  if (!isLeader) return;
  clearTimeout(saveTimer);
  if (now) return idb.set("sync", state);
  saveTimer = setTimeout(() => void idb.set("sync", state).catch((e) => console.warn("save failed", e)), SAVE_DELAY);
}

function scheduleStoreSave() {
  if (!isLeader) return;
  clearTimeout(storeSaveTimer);
  storeSaveTimer = setTimeout(() => void saveStore(), SAVE_DELAY);
}

function saveStore() {
  const { nodes, hideCompleted } = useStore.getState();
  // AI drafts are not saved: they are suggestions until accepted.
  const kept: Nodes = {};
  for (const [id, n] of Object.entries(nodes)) if (!n.ghost) kept[id] = { ...n, children: n.children.filter((c) => !nodes[c]?.ghost) };
  return idb.setMany({ store: { nodes: kept, hideCompleted } }).catch((e) => console.warn("save failed", e));
}

async function flushSaves() {
  if (!isLeader) return;
  clearTimeout(saveTimer);
  clearTimeout(storeSaveTimer);
  if (syncing()) runDiff();
  await Promise.all([idb.set("sync", state), saveStore()]);
}

/** For the status badge tooltip. */
export function describe(): string {
  const { status, pending: n, user } = useSync.getState();
  const who = user ? ` as ${user.email}` : "";
  switch (status) {
    case "synced":
      return `All changes saved${who}`;
    case "syncing":
      return n ? `Saving ${n} change${n === 1 ? "" : "s"}…` : "Syncing…";
    case "offline":
      return n ? `Offline: ${n} change${n === 1 ? "" : "s"} will sync when you are back` : "Offline";
    case "local":
      return "Saved on this device only";
    case "error":
      return "Sync problem, retrying";
    default:
      return "";
  }
}

// Re-exported for tests and debugging in the console.
export const __debug = { state: () => state, pending, FIELDS, ROOT };
