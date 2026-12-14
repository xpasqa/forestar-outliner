import "@fontsource-variable/plus-jakarta-sans";
import "./landing.css";

/**
 * Homepage demo. Everything lives in memory and is scripted: no network, no
 * storage. It shows the three ways AI works inside a Forestar outline.
 */

interface Item {
  id: string;
  text: string;
  todo?: boolean;
  done?: boolean;
  chips?: string[]; // "P1", "Today", "Tomorrow", "Mon"…
  branch?: boolean;
  folded?: boolean;
  ghost?: boolean; // AI draft, not accepted yet
  flash?: boolean;
  kids?: Item[];
}

const initial = (): Item[] => [
  {
    id: "ml", text: "Learn machine learning", kids: [
      {
        id: "fund", text: "Fundamentals", branch: true, kids: [
          { id: "la", text: "Linear algebra refresher", todo: true, done: true, chips: ["P1"] },
          { id: "prob", text: "Probability & statistics", todo: true, chips: ["Mon"] },
          { id: "gd", text: "Gradient descent, by hand", todo: true },
        ],
      },
      {
        id: "build", text: "Build something small", branch: true, kids: [
          { id: "data", text: "Pick a small dataset", todo: true, chips: ["Today"] },
        ],
      },
    ],
  },
  {
    id: "ship", text: "Ship Forestar v1", kids: [
      { id: "landing", text: "Landing page", todo: true, chips: ["P1", "Today"] },
      { id: "testers", text: "Invite 10 testers", todo: true, chips: ["Fri"] },
    ],
  },
];

let tree = initial();
let picks: { id: string; reason: string }[] = [];
let thinking: string | null = null; // id of the branch the AI is working on
let busy = false;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const outline = $("demo");
const focusBox = $("focus");
const capture = $("capture");
const captureText = $("capture-text");
const explain = $("explain");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function find(id: string, list = tree): Item | undefined {
  for (const it of list) {
    if (it.id === id) return it;
    const hit = it.kids && find(id, it.kids);
    if (hit) return hit;
  }
}

function countTodos(it: Item): [number, number] {
  let done = 0, total = 0;
  for (const k of it.kids ?? []) {
    if (k.todo && !k.ghost) {
      total++;
      if (k.done) done++;
    }
    const [d, t] = countTodos(k);
    done += d;
    total += t;
  }
  return [done, total];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function chip(c: string) {
  const cls = c === "P1" ? "p1" : c === "Today" ? "today" : c.startsWith("→") ? "proj" : "date";
  return `<span class="chip ${cls}">${esc(c)}</span>`;
}

function renderItem(it: Item, project: boolean): string {
  const pickNo = picks.findIndex((p) => p.id === it.id);
  const hasKids = !!it.kids?.length || thinking === it.id;
  const [done, total] = project ? countTodos(it) : [0, 0];
  const ghostKids = it.kids?.some((k) => k.ghost);
  return `<div class="node${project ? " project" : ""}${it.folded ? " folded" : ""}${it.ghost ? " ghost" : ""}${it.flash ? " flash" : ""}${pickNo >= 0 ? " picked" : ""}" data-id="${it.id}">
    <div class="row">
      ${hasKids ? `<button class="caret" aria-label="Fold"></button>` : ""}
      <span class="dot"></span>
      ${it.todo ? `<button class="check${it.done ? " done" : ""}" aria-label="Done"></button>` : ""}
      <span class="text${it.branch ? " strong" : ""}">${esc(it.text)}</span>
      ${(it.chips ?? []).map(chip).join("")}
      ${pickNo >= 0 ? `<span class="pick-no">${pickNo + 1}</span>` : ""}
      ${project && total ? `<span class="chip progress">${done}/${total}</span>` : ""}
    </div>
    ${hasKids ? `<div class="kids">
      ${(it.kids ?? []).map((k) => renderItem(k, false)).join("")}
      ${thinking === it.id ? `<div class="thinking"><i></i><i></i><i></i> Growing branches…</div>` : ""}
      ${ghostKids && !thinking ? `<div class="ai-bar"><span>✦ AI draft</span><button data-act="accept">Accept all</button><button data-act="discard">Discard</button></div>` : ""}
    </div>` : ""}
  </div>`;
}

function render() {
  outline.innerHTML = tree.map((p) => renderItem(p, true)).join("");
}

function say(html: string) {
  explain.innerHTML = html;
}

// ── Interactions inside the outline ──
outline.addEventListener("click", (e) => {
  const t = e.target as HTMLElement;
  const id = t.closest<HTMLElement>(".node")?.dataset.id;
  const it = id ? find(id) : undefined;
  if (t.matches(".caret") && it) {
    it.folded = !it.folded;
  } else if (t.matches(".check") && it) {
    it.done = !it.done;
  } else if (t.dataset.act === "accept" || t.dataset.act === "discard") {
    const branch = find("build")!;
    branch.kids = branch.kids!.filter((k) => !k.ghost || t.dataset.act === "accept").map((k) => ({ ...k, ghost: false }));
    say(t.dataset.act === "accept" ? "Accepted. The suggestions are now ordinary tasks you can edit, move or delete." : "Discarded. Nothing changed.");
  } else return;
  render();
});

// ── The three demos ──
const demos: Record<string, () => Promise<void>> = {
  async suggest() {
    const branch = find("build")!;
    branch.folded = false;
    branch.kids = branch.kids!.filter((k) => !k.ghost);
    thinking = "build";
    say("<b>Suggest.</b> The AI reads the branch and what surrounds it: the project, its siblings, the tasks already there. Then it proposes next steps as a draft.");
    render();
    await sleep(700);
    thinking = null;
    for (const [text, chips] of [
      ["Split it into training and test sets", undefined],
      ["Train a logistic regression baseline", ["P1"]],
      ["Plot the errors and note one lesson", undefined],
    ] as [string, string[] | undefined][]) {
      branch.kids!.push({ id: "s" + Math.random(), text, todo: true, chips, ghost: true });
      render();
      await sleep(420);
    }
    say("<b>Suggest.</b> Drafts appear in purple. Nothing changes until you <b>Accept</b>; Discard leaves your outline as it was.");
  },

  async recommend() {
    focusBox.hidden = false;
    focusBox.innerHTML = `<div class="focus-head">✦ Thinking about what matters now…</div>`;
    say("<b>Recommend.</b> The AI looks at every open task: due dates, priority, what you already started and how long things have waited.");
    await sleep(900);
    picks = [
      { id: "data", reason: "Due today, and the rest of the branch depends on it." },
      { id: "landing", reason: "Priority 1 and due today." },
      { id: "prob", reason: "The next fundamental; it's due Monday." },
    ];
    focusBox.innerHTML = `<div class="focus-head">✦ Do these next</div><ol>${picks
      .map((p) => `<li><b>${esc(find(p.id)!.text)}</b><span>${esc(p.reason)}</span></li>`)
      .join("")}</ol>`;
    render();
    say("<b>Recommend.</b> Three picks, each with a reason, so you can start instead of scrolling a long list.");
  },

  async tidy() {
    const note = "tomorrow 3pm review the model results, important";
    capture.hidden = false;
    captureText.textContent = "";
    say("<b>Tidy.</b> Write the way you talk, in any language.");
    for (const ch of note) {
      captureText.textContent += ch;
      await sleep(34);
    }
    await sleep(350);
    captureText.textContent = "✦ Tidying…";
    await sleep(800);
    capture.hidden = true;
    const ml = find("ml")!;
    ml.folded = false;
    const item: Item = { id: "t" + Math.random(), text: "Review model results at 15:00", todo: true, chips: ["P1", "Tomorrow"], flash: true };
    ml.kids!.push(item);
    render();
    say("<b>Tidy.</b> The AI kept the task short, set the date (tomorrow) and priority (P1), and put it on the right trunk: <b>Learn machine learning</b>.");
    await sleep(1600);
    item.flash = false;
    render();
  },
};

const buttons = document.querySelectorAll<HTMLButtonElement>(".demo-btn");
buttons.forEach((b) =>
  b.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    buttons.forEach((x) => (x.disabled = true));
    b.classList.add("active");
    try {
      await demos[b.dataset.demo!]();
    } finally {
      busy = false;
      buttons.forEach((x) => (x.disabled = false));
      b.classList.remove("active");
    }
  }),
);

$("reset").addEventListener("click", () => {
  if (busy) return;
  tree = initial();
  picks = [];
  thinking = null;
  focusBox.hidden = true;
  capture.hidden = true;
  say("Pick one of the three above to see what the AI does.");
  render();
});

render();

// Download buttons name the visitor's computer (Windows or Mac).
if (/Windows/i.test(navigator.userAgent)) {
  document.querySelectorAll<HTMLElement>("[data-os-download]").forEach((a) => (a.textContent = "Download for Windows"));
  document.querySelectorAll<HTMLElement>("[data-os-label]").forEach((a) => (a.textContent = "Download for Windows"));
}
