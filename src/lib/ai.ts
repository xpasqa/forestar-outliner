import type { AiAction, Priority } from "../types";

/**
 * AI layer. `runAi` streams suggestions from the Forestar server (which calls
 * the user's own OpenAI-compatible provider). When the server has no AI key, you are not signed in, or the
 * server is unreachable, it falls back to the built-in offline suggestions.
 */

export interface DraftNode {
  text: string;
  todo?: boolean;
  priority?: Priority;
  children?: DraftNode[];
}

export interface AiContext {
  text: string;
  /** Ancestor texts, top to bottom. */
  path: string[];
  siblings: string[];
  children: { text: string; done?: boolean; priority?: Priority; todo?: boolean }[];
}

export const AI_LABEL: Record<AiAction, string> = {
  guide: "Guiding",
  breakdown: "Growing branches",
  explore: "Growing leaves",
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("aborted", "AbortError"));
    });
  });

type Topic = "build" | "launch" | "learn" | "travel" | "content" | "generic";

function detectTopic(ctx: AiContext): Topic {
  const s = [ctx.text, ...ctx.path].join(" ").toLowerCase();
  if (/(launch|release|ship|go.?live|rilis)/.test(s)) return "launch";
  if (/(learn|course|study|practice|belajar)/.test(s)) return "learn";
  if (/(trip|travel|vacation|holiday|itinerary)/.test(s)) return "travel";
  if (/(content|marketing|post|video|article|blog|newsletter)/.test(s)) return "content";
  if (/(build|make|app|feature|website|editor|integrat|prototype|code)/.test(s)) return "build";
  return "generic";
}

const short = (t: string) => {
  const clean = t.replace(/\s+/g, " ").trim() || "this";
  return clean.length > 48 ? clean.slice(0, 45) + "…" : clean;
};

const SUBTASKS: Record<Topic, string[][]> = {
  build: [
    ["Write down the 3 things it must do", "Sketch the main flow on paper", "Set up the project structure", "Build the core first, skip the polish", "Test with 2–3 people and note feedback"],
    ["Define what 'done' looks like", "Find 1–2 similar references", "Make the roughest version that works", "Fix the most important edge cases", "Clean up and write a short doc"],
  ],
  launch: [
    ["Lock the release date", "Prepare a simple landing page", "Write the launch announcement", "Set up a feedback channel", "Launch and watch the first 48 hours"],
    ["List the first 10 people to tell", "Record a short demo (GIF or 30s video)", "Checklist of blocking bugs", "Pick success metrics for week one"],
  ],
  learn: [
    ["Write a measurable learning goal", "Pick one main resource", "Schedule 30 minutes a day", "Build a small practice project", "Explain it to someone else"],
    ["Map what you know vs. don't know", "Do 5 basic exercises", "Note what's confusing", "Weekly review"],
  ],
  travel: [
    ["Set dates and budget", "Book transport", "Book accommodation", "Draft a rough itinerary", "Packing checklist"],
    ["Check documents (ID, passport, visa)", "Compare 3 places to stay", "Mark 3 must-see spots", "Set aside an emergency fund"],
  ],
  content: [
    ["Pick one core message", "Study 3 pieces that worked well", "Write a draft or script", "Produce the first version", "Schedule publishing and distribution"],
    ["Know the audience and their problem", "Brainstorm 10 titles", "Choose the format (thread, video, article)", "Create and review"],
  ],
  generic: [
    ["Define the outcome you want", "Gather the info and materials you need", "Do a first version", "Review and improve", "Wrap up and mark it done"],
    ["Find the smallest step you can do today", "Identify who needs to be involved", "Split the biggest part into 2–3 pieces", "Block focus time on your calendar"],
  ],
};

function breakdown(ctx: AiContext, variant: number): DraftNode[] {
  const sets = SUBTASKS[detectTopic(ctx)];
  const items = sets[variant % sets.length];
  return items.map((text, i) => ({ text, todo: true, priority: i === 0 ? 1 : undefined }));
}

function explore(ctx: AiContext, variant: number): DraftNode[] {
  const t = short(ctx.text);
  const v = variant % 2;
  return [
    {
      text: "Questions to answer",
      children: v === 0
        ? [{ text: `Who is "${t}" really for?` }, { text: "What happens if this never gets done?" }, { text: "How will you know it worked?" }]
        : [{ text: "What's the simplest version that's still useful?" }, { text: "Who has already solved something similar?" }, { text: "What time and energy limits are realistic?" }],
    },
    {
      text: "Other angles",
      children: v === 0
        ? [{ text: "Invert it: what would guarantee failure?" }, { text: "What if you did it in 1 day instead of 1 month?" }]
        : [{ text: "Look at it from the user's side, not the maker's" }, { text: "Could existing tools already cover this?" }, { text: "What would a competitor do?" }],
    },
    {
      text: "Risks & assumptions",
      children: [{ text: "The biggest untested assumption" }, { text: v === 0 ? "Dependencies on other people or tools" : "Scope creep halfway through" }],
    },
  ];
}

function guide(ctx: AiContext, variant: number): DraftNode[] {
  const open = ctx.children.filter((c) => !c.done && c.text.trim());
  const done = ctx.children.filter((c) => c.done).length;
  const steps: DraftNode[] = [];

  if (open.length) {
    const next = [...open].sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9))[0];
    steps.push({ text: `Do this first: "${short(next.text)}"`, todo: true, priority: 1 });
    if (open.length > 3) steps.push({ text: `${open.length} items are open. Pick at most 3 for this week and park the rest.` });
    if (done) steps.push({ text: `${done} of ${ctx.children.length} done. Good momentum, don't add scope yet.` });
    const vague = open.find((c) => c.text.split(" ").length <= 2);
    if (vague) steps.push({ text: `"${short(vague.text)}" is still vague. Break it into concrete steps.` });
  } else {
    const first = SUBTASKS[detectTopic(ctx)][variant % 2][0];
    steps.push({ text: `Start with: ${first.toLowerCase()}`, todo: true, priority: 1 });
    steps.push({ text: "Describe the end result in one sentence" });
    steps.push({ text: "Set a small deadline to keep momentum, e.g. @fri" });
  }
  if (ctx.path.length) steps.push({ text: `Remember the context: this is part of "${short(ctx.path[ctx.path.length - 1])}"` });

  return [{ text: variant % 2 ? "Suggested next steps" : "Guidance", children: steps }];
}

/** Shown to the user when the AI fails (as opposed to being unavailable). */
export class AiError extends Error {}

/** The server cannot do AI right now (no key, not signed in, offline). */
export class AiUnavailable extends Error {}

/** One-shot AI call (parse, focus, triage). */
export async function aiJson<T>(path: "parse" | "focus" | "triage", body: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api/v1/ai/" + path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Forestar-Client": "web" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new AiUnavailable("server unreachable");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error;
    if (res.status === 401 || err?.code === "ai_not_configured" || !err) {
      throw new AiUnavailable(err?.code ?? `HTTP ${res.status}`);
    }
    throw new AiError(err.message ?? "The AI could not answer.");
  }
  return data.result as T;
}

/** Yields suggested nodes as they arrive. */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** Shown by the coach once it has proposed a complete plan (hidden in the UI). */
export const PLAN_READY = "[[PLAN_READY]]";

export async function* runAi(
  action: AiAction,
  ctx: AiContext,
  variant = 0,
  signal?: AbortSignal,
  conversation?: ChatMessage[],
): AsyncGenerator<DraftNode> {
  if (conversation?.length) {
    // A plan from a Guide chat needs the real AI; there is no offline version.
    yield* runRemote(action, ctx, variant, signal, conversation);
    return;
  }
  try {
    yield* runRemote(action, ctx, variant, signal);
  } catch (e) {
    if (!(e instanceof AiUnavailable)) throw e;
    console.info("AI: using offline suggestions (" + e.message + ")");
    yield* runMock(action, ctx, variant, signal);
  }
}

async function* runRemote(
  action: AiAction,
  ctx: AiContext,
  variant: number,
  signal?: AbortSignal,
  conversation?: ChatMessage[],
): AsyncGenerator<DraftNode> {
  let res: Response;
  try {
    res = await fetch("/api/v1/ai", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Forestar-Client": "web" },
      body: JSON.stringify(conversation?.length ? { action, context: ctx, variant, conversation } : { action, context: ctx, variant }),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new AiUnavailable("server unreachable");
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => null))?.error ?? {};
    if (res.status === 401 || res.status >= 502 || err.code === "ai_not_configured") {
      throw new AiUnavailable(err.code ?? `HTTP ${res.status}`);
    }
    throw new AiError(err.message ?? `AI request failed (${res.status})`);
  }

  // Parse Server-Sent Events from the response stream.
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let cut: number;
    while ((cut = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (event === "draft") yield toDraft(JSON.parse(data));
      else if (event === "error") throw new AiError(JSON.parse(data).message ?? "The AI could not answer.");
      else if (event === "done") return;
    }
  }
}

function toDraft(d: { text: string; todo?: boolean; priority?: number; children?: unknown[] }): DraftNode {
  return {
    text: d.text,
    todo: d.todo || undefined,
    priority: d.priority && d.priority >= 1 && d.priority <= 4 ? (d.priority as Priority) : undefined,
    children: d.children?.map((c) => toDraft(c as Parameters<typeof toDraft>[0])),
  };
}

/** Offline suggestions from templates, streamed with small delays. */
async function* runMock(
  action: AiAction,
  ctx: AiContext,
  variant = 0,
  signal?: AbortSignal,
): AsyncGenerator<DraftNode> {
  await sleep(500 + Math.random() * 400, signal);
  const out = action === "breakdown" ? breakdown(ctx, variant) : action === "explore" ? explore(ctx, variant) : guide(ctx, variant);
  for (const node of out) {
    yield node;
    await sleep(160 + Math.random() * 140, signal);
  }
}

/** One turn of the Guide chat (see streamText). */
export function chatGuide(ctx: AiContext, messages: ChatMessage[], onText: (textSoFar: string) => void, signal?: AbortSignal): Promise<string> {
  return streamText("/api/v1/ai/chat", { context: ctx, messages }, onText, signal);
}

export interface HomeTask {
  text: string;
  trunk?: string;
  due?: string;
  priority?: number;
  doing?: boolean;
}

/** One turn of the Home assistant (see streamText). */
export function chatHome(
  body: { today: string; name?: string; trunks: string[]; tasks: HomeTask[]; messages: ChatMessage[] },
  onText: (textSoFar: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  return streamText("/api/v1/ai/home", body, onText, signal);
}

/**
 * Stream a chat reply as text, calling onText with the text so far. Throws
 * AiUnavailable when there is no AI key (or no server), AiError otherwise.
 */
async function streamText(url: string, body: unknown, onText: (textSoFar: string) => void, signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Forestar-Client": "web" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new AiUnavailable("server unreachable");
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => null))?.error ?? {};
    if (res.status === 401 || res.status >= 502 || err.code === "ai_not_configured") throw new AiUnavailable(err.code ?? `HTTP ${res.status}`);
    throw new AiError(err.message ?? `AI request failed (${res.status})`);
  }
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let cut: number;
    while ((cut = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data += line.slice(6);
      }
      if (event === "delta") {
        text += JSON.parse(data).text ?? "";
        onText(text);
      } else if (event === "error") throw new AiError(JSON.parse(data).message ?? "The AI could not answer.");
      else if (event === "done") return text;
    }
  }
  return text;
}
