import hljs from "highlight.js/lib/common";
import { Marked, Renderer } from "marked";
import type { Block, Op } from "../src/parse.ts";

type ToolBlock = Extract<Block, { kind: "tool" }>;
type Result = { text: string; isError: boolean };

const MERMAID_URL = "https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs";
const TURNS_PER_PAGE = 30; // turns rendered at first; older ones on "Show earlier"

const $ = (id: string) => document.getElementById(id)!;
const main = $("main");
const jump = $("jump");

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;

// ---------------------------------------------------------------- markdown

function highlight(code: string, lang: string) {
  try {
    if (lang && hljs.getLanguage(lang)) return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
  } catch {}
  return esc(code);
}

function codeHtml(code: string, lang: string) {
  return `<div class="code"><div class="code-head"><span>${esc(lang || "text")}</span><button class="copy" type="button" data-copy-code>Copy</button></div><pre><code class="hljs">${highlight(code, lang)}</code></pre></div>`;
}

const md = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => esc(text), // raw HTML in a reply is shown as text, never run
    code({ text, lang }) {
      const l = (lang ?? "").trim().split(/\s+/)[0]!.toLowerCase();
      if (l === "mermaid") return `<div class="mermaid-src" data-src="${esc(text)}">${codeHtml(text, l)}</div>`;
      return codeHtml(text, l);
    },
    link({ href, title, tokens }) {
      const inner = this.parser.parseInline(tokens);
      if (!/^(https?:|mailto:|#)/i.test(href)) return inner;
      return `<a href="${esc(href)}" target="_blank" rel="noreferrer"${title ? ` title="${esc(title)}"` : ""}>${inner}</a>`;
    },
    image({ href, text }) {
      return /^https?:/i.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noreferrer">${esc(text || href)}</a>` : esc(text);
    },
    table(token) {
      return `<div class="table-wrap">${Renderer.prototype.table.call(this, token)}</div>`;
    },
  },
});

function prose(text: string): HTMLElement {
  const el = h("div", "prose");
  el.innerHTML = md.parse(text) as string;
  if (el.querySelector(".mermaid-src")) queueMicrotask(() => renderMermaid(el));
  return el;
}

let mermaid: Promise<any> | null = null;
let mermaidId = 0;
async function renderMermaid(root: HTMLElement) {
  try {
    mermaid ??= import(/* @vite-ignore */ MERMAID_URL).then((m) => {
      const css = getComputedStyle(document.documentElement);
      const v = (name: string) => css.getPropertyValue(name).trim();
      m.default.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "base",
        fontFamily: "Geist Variable, sans-serif",
        themeVariables: {
          darkMode: dark(),
          background: v("--code-bg"),
          primaryColor: v("--raised"),
          primaryBorderColor: v("--accent"),
          primaryTextColor: v("--text"),
          secondaryColor: v("--bubble"),
          tertiaryColor: v("--code-bg"),
          lineColor: v("--muted"),
          textColor: v("--text"),
          fontSize: "14px",
        },
      });
      return m.default;
    });
    const m = await mermaid;
    for (const n of root.querySelectorAll<HTMLElement>(".mermaid-src")) {
      try {
        const { svg } = await m.render(`mermaid-${++mermaidId}`, n.dataset.src ?? "");
        const fig = h("div", "mermaid");
        fig.innerHTML = svg;
        n.replaceWith(fig);
      } catch {
        n.classList.remove("mermaid-src"); // leave the source showing
      }
    }
  } catch {
    mermaid = null; // offline: the source stays as a code block
  }
}

// ---------------------------------------------------------------- tools

const short = (s: unknown, n = 140) => {
  const t = String(s ?? "").split("\n")[0]!.trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
let cwd = "";
const rel = (p: unknown) => {
  const s = String(p ?? "");
  return cwd && s.startsWith(cwd + "/") ? s.slice(cwd.length + 1) : s.replace(/^\/Users\/[^/]+/, "~");
};
const isAgent = (b: ToolBlock) => b.name === "Agent" || b.name === "Task";
const lines = (s: unknown) => (s ? String(s).split("\n").length : 0);

type Kind = { one: string; many: (n: number) => string };
const KINDS: Record<string, Kind> = {
  command: { one: "ran a command", many: (n) => `ran ${n} commands` },
  read: { one: "read a file", many: (n) => `read ${n} files` },
  edit: { one: "edited a file", many: (n) => `edited ${n} files` },
  search: { one: "searched the code", many: (n) => `searched ${n} times` },
  web: { one: "looked something up online", many: (n) => `made ${n} web lookups` },
  skill: { one: "loaded a skill", many: (n) => `loaded ${n} skills` },
  todo: { one: "updated the task list", many: () => "updated the task list" },
  message: { one: "sent a message", many: (n) => `sent ${n} messages` },
  tool: { one: "used a tool", many: (n) => `used ${n} tools` },
};
function kindOf(name: string): string {
  if (/^(Bash|BashOutput|KillShell|KillBash|TaskOutput|TaskStop)$/.test(name)) return "command";
  if (name === "Read") return "read";
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name)) return "edit";
  if (/^(Grep|Glob|LS)$/.test(name)) return "search";
  if (/^(WebFetch|WebSearch)$/.test(name)) return "web";
  if (name === "Skill") return "skill";
  if (/^(TodoWrite|TaskCreate|TaskUpdate|TaskList)$/.test(name)) return "todo";
  if (name === "SendMessage") return "message";
  return "tool";
}

function editStats(b: ToolBlock): [number, number] | null {
  const i = b.input as any;
  if (b.name === "Edit") return diffStats(String(i.old_string ?? ""), String(i.new_string ?? ""));
  if (b.name === "MultiEdit" && Array.isArray(i.edits))
    return i.edits.reduce((acc: [number, number], e: any) => {
      const [a, d] = diffStats(String(e.old_string ?? ""), String(e.new_string ?? ""));
      return [acc[0] + a, acc[1] + d];
    }, [0, 0]);
  if (b.name === "Write") return diffStats("", String(i.content ?? ""));
  return null;
}

/** A path as [file name, folder]: the name is what you scan for, the folder can be cut. */
function file(p: unknown): [string, string] {
  const r = rel(p);
  const k = r.lastIndexOf("/");
  return k < 0 ? [r, ""] : [r.slice(k + 1), r.slice(0, k)];
}

/** The one-line description of a call: [label, target, monospace target?, faint detail]. */
function describe(b: ToolBlock): [string, string, boolean, string?] {
  const i = b.input as any;
  switch (b.name) {
    case "Bash":
      return ["Bash", short(i.command, 200), true];
    case "Read": {
      const range = i.offset ? `:${i.offset}${i.limit ? `–${Number(i.offset) + Number(i.limit)}` : ""}` : "";
      const [name, dir] = file(i.file_path);
      return ["Read", name + range, true, dir];
    }
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit": {
      const [name, dir] = file(i.file_path ?? i.notebook_path);
      return [b.name, name, true, dir];
    }
    case "Grep":
      return ["Grep", `${short(i.pattern, 80)}${i.path ? `  in ${rel(i.path)}` : ""}`, true];
    case "Glob":
      return ["Glob", short(i.pattern), true];
    case "WebFetch":
      return ["WebFetch", short(i.url), true];
    case "WebSearch":
      return ["WebSearch", short(i.query), false];
    case "Skill":
      return ["Skill", short(i.skill), true];
    case "Agent":
    case "Task":
      return ["Agent", short(i.description || i.prompt), false];
  }
  const m = b.name.match(/^mcp__(.+?)__(.+)$/);
  const label = m ? `${m[1]!.replace(/^(claude_ai_|plugin_[^_]+_)/, "")} · ${m[2]}` : b.name;
  const first = Object.values(i).find((v) => typeof v === "string" && v.trim());
  return [label, short(first, 120), false];
}

function toolTitle(b: ToolBlock): string {
  const [, target] = describe(b);
  const verbs: Record<string, string> = { Bash: "Ran", Read: "Read", Edit: "Edited", MultiEdit: "Edited", Write: "Wrote", Grep: "Searched for", Glob: "Listed", WebFetch: "Fetched", WebSearch: "Searched the web for", Skill: "Loaded skill" };
  const verb = verbs[b.name];
  return verb ? `${verb} ${target}` : `${describe(b)[0]}${target ? `  ${target}` : ""}`;
}

// ---------------------------------------------------------------- diff

type DiffLine = [" " | "+" | "-", string];
function diffLines(a: string, b: string): DiffLine[] {
  const split = (s: string) => (s ? s.replace(/\n$/, "").split("\n") : []); // a final newline is not a line
  const x = split(a);
  const y = split(b);
  if (x.length * y.length > 4_000_000) return [...x.map((l): DiffLine => ["-", l]), ...y.map((l): DiffLine => ["+", l])];
  // shortcut: plain LCS table, fine for edit-sized strings (capped above)
  const n = x.length, m = y.length;
  const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i]![j] = x[i] === y[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) out.push([" ", x[i++]!]), j++;
    else if (t[i + 1]![j]! >= t[i]![j + 1]!) out.push(["-", x[i++]!]);
    else out.push(["+", y[j++]!]);
  }
  while (i < n) out.push(["-", x[i++]!]);
  while (j < m) out.push(["+", y[j++]!]);
  return out;
}
function diffStats(a: string, b: string): [number, number] {
  const d = diffLines(a, b);
  return [d.filter((l) => l[0] === "+").length, d.filter((l) => l[0] === "-").length];
}
function diffEl(a: string, b: string, path?: string): HTMLElement {
  const box = h("div", "diff");
  if (path) box.append(h("div", "diff-head", path));
  const body = h("div", "diff-body");
  const d = diffLines(a, b);
  const CONTEXT = 3;
  for (let k = 0; k < d.length; ) {
    if (d[k]![0] === " ") {
      let e = k;
      while (e < d.length && d[e]![0] === " ") e++;
      const keepHead = k === 0 ? 0 : CONTEXT, keepTail = e === d.length ? 0 : CONTEXT;
      if (e - k > keepHead + keepTail + 1) {
        for (let q = k; q < k + keepHead; q++) body.append(diffRow(d[q]!));
        body.append(h("div", "diff-gap", `${e - k - keepHead - keepTail} unchanged lines`));
        for (let q = e - keepTail; q < e; q++) body.append(diffRow(d[q]!));
      } else for (let q = k; q < e; q++) body.append(diffRow(d[q]!));
      k = e;
    } else body.append(diffRow(d[k++]!));
  }
  box.append(body);
  return box;
}
function diffRow([sign, text]: DiffLine) {
  const r = h("div", `diff-line ${sign === "+" ? "add" : sign === "-" ? "del" : "ctx"}`);
  r.append(h("span", "diff-sign", sign === " " ? "" : sign), h("span", "diff-text", text || " "));
  return r;
}

// ---------------------------------------------------------------- session state

const results = new Map<string, Result>();
const built = new Map<string, HTMLElement>(); // tool id -> its row, once its run was opened
const runOf = new Map<string, Run>(); // tool id -> the run it is in
let blocks: Block[] = [];
let rendered = 0; // blocks[rendered..] are on screen (older ones wait behind "Show earlier")

function preEl(text: string, cls = "") {
  const pre = h("pre", `out ${cls}`.trim());
  pre.textContent = text;
  return pre;
}

function toolBody(b: ToolBlock): HTMLElement {
  const i = b.input as any;
  const body = h("div", "tool-body");
  const r = results.get(b.id);
  switch (b.name) {
    case "Bash":
      body.insertAdjacentHTML("beforeend", codeHtml(String(i.command ?? ""), "bash"));
      if (i.description) body.prepend(h("div", "tool-note", String(i.description)));
      break;
    case "Edit":
      body.append(diffEl(String(i.old_string ?? ""), String(i.new_string ?? "")));
      break;
    case "MultiEdit":
      for (const e of Array.isArray(i.edits) ? i.edits : []) body.append(diffEl(String(e.old_string ?? ""), String(e.new_string ?? "")));
      break;
    case "Write":
      body.append(diffEl("", String(i.content ?? "")));
      break;
    case "Read":
      break;
    default:
      body.insertAdjacentHTML("beforeend", codeHtml(JSON.stringify(i, null, 2), "json"));
  }
  const editOk = /^(Edit|MultiEdit|Write)$/.test(b.name) && r && !r.isError;
  if (r && !editOk) {
    if (r.text.trim()) body.append(preEl(r.text, r.isError ? "error" : ""));
    else body.append(h("div", "tool-note", "No output"));
  } else if (!r) body.append(h("div", "tool-note pending-note", "Waiting for the result…"));
  return body;
}

function toolRow(b: ToolBlock): HTMLElement {
  const row = h("details", "tool");
  const sum = h("summary");
  const [label, target, mono, detail] = describe(b);
  sum.append(h("span", "tool-label", label), h("span", mono ? "tool-target mono" : "tool-target", target));
  if (detail) sum.append(h("span", "tool-detail", `\u200e${detail}\u200e`)); // marks keep "~" in place under rtl
  const st = editStats(b);
  if (st) {
    const s = h("span", "stats");
    if (st[0]) s.append(h("span", "plus", `+${st[0]}`));
    if (st[1]) s.append(h("span", "minus", `−${st[1]}`));
    sum.append(s);
  }
  row.append(sum);
  row.classList.toggle("failed", !!results.get(b.id)?.isError);
  row.classList.toggle("pending", !results.has(b.id));
  row.addEventListener("toggle", () => {
    if (row.open && !row.querySelector(".tool-body")) row.append(toolBody(b));
  });
  return row;
}

/** A run of consecutive tool calls and thoughts, folded into one line. */
class Run {
  el = h("details", "run");
  label = h("span", "run-label");
  list: HTMLElement | null = null;
  members: Block[] = [];
  constructor() {
    const sum = h("summary");
    sum.append(h("span", "run-icon"), this.label, h("span", "chev"));
    this.el.append(sum);
    this.el.addEventListener("toggle", () => {
      if (!this.el.open || this.list) return;
      this.list = h("div", "run-list");
      for (const m of this.members) this.addRow(m);
      this.el.append(this.list);
    });
  }
  add(b: Block) {
    this.members.push(b);
    if (b.kind === "tool") runOf.set(b.id, this);
    if (this.list) this.addRow(b);
    this.update();
  }
  private addRow(b: Block) {
    if (b.kind === "tool") {
      const row = toolRow(b);
      built.set(b.id, row);
      this.list!.append(row);
    } else if (b.kind === "thinking" && b.text) {
      const row = h("details", "tool thought");
      const sum = h("summary");
      sum.append(h("span", "tool-label", "Thought"), h("span", "tool-target", short(b.text, 160)));
      row.append(sum);
      row.addEventListener("toggle", () => {
        if (row.open && !row.querySelector(".tool-body")) {
          const body = h("div", "tool-body");
          body.append(prose(b.text));
          row.append(body);
        }
      }, { once: false });
      this.list!.append(row);
    }
  }
  update() {
    const tools = this.members.filter((m): m is ToolBlock => m.kind === "tool");
    const thoughts = this.members.filter((m) => m.kind === "thinking");
    const ms = thoughts.reduce((s, t) => s + ((t as any).ms ?? 0), 0);
    const parts: string[] = [];
    if (thoughts.length) parts.push(ms >= 1000 ? `thought for ${Math.round(ms / 1000)}s` : "thought");
    if (tools.length === 1) parts.push(toolTitle(tools[0]!));
    else {
      const counts = new Map<string, number>();
      for (const t of tools) counts.set(kindOf(t.name), (counts.get(kindOf(t.name)) ?? 0) + 1);
      for (const [k, n] of counts) parts.push(n === 1 ? KINDS[k]!.one : KINDS[k]!.many(n));
    }
    const text = parts.join(", ");
    this.label.textContent = text.charAt(0).toUpperCase() + text.slice(1);
    const failed = tools.filter((t) => results.get(t.id)?.isError).length;
    this.el.classList.toggle("failed", failed > 0);
    this.el.dataset.failed = failed ? `${failed} failed` : "";
    this.el.classList.toggle("pending", tools.some((t) => !results.has(t.id)));
    this.el.classList.toggle("static", !tools.length && !thoughts.some((t) => (t as any).text));
  }
}

function agentRow(b: ToolBlock): HTMLElement {
  const i = b.input as any;
  const row = h("details", "run agent");
  const sum = h("summary");
  sum.append(h("span", "run-icon agent-icon"), h("span", "run-label", short(i.description || "Subagent", 160)));
  if (i.subagent_type) sum.append(h("span", "agent-type", String(i.subagent_type)));
  sum.append(h("span", "chev"));
  row.append(sum);
  const sync = () => {
    row.classList.toggle("pending", !results.has(b.id));
    row.classList.toggle("failed", !!results.get(b.id)?.isError);
  };
  sync();
  (row as any).sync = sync;
  row.addEventListener("toggle", () => {
    if (!row.open) return;
    row.querySelector(".tool-body")?.remove();
    const body = h("div", "tool-body");
    if (i.prompt) {
      const p = h("details", "agent-prompt");
      const ps = h("summary", "", "Prompt");
      ps.append(h("span", "chev"));
      p.append(ps, preEl(String(i.prompt)));
      body.append(p);
    }
    const r = results.get(b.id);
    if (r) body.append(r.isError ? preEl(r.text, "error") : prose(r.text));
    else body.append(h("div", "tool-note pending-note", "Still running…"));
    row.append(body);
  });
  return row;
}

// ---------------------------------------------------------------- turns

class Turn {
  el = h("section", "turn");
  body = h("div", "turn-body");
  foot = h("div", "turn-foot");
  texts: string[] = [];
  copy = h("button", "copy turn-copy", "Copy reply");
  dur = h("span", "turn-dur");
  constructor() {
    this.copy.type = "button";
    this.copy.hidden = true;
    this.copy.addEventListener("click", () => copyText(this.texts.join("\n\n"), this.copy));
    this.foot.append(this.dur, this.copy);
    this.el.append(this.body, this.foot);
  }
}

class Appender {
  turn: Turn | null = null;
  run: Run | null = null;
  constructor(readonly root: Node) {}
  private ensureTurn() {
    if (!this.turn) {
      this.turn = new Turn();
      this.root.appendChild(this.turn.el);
    }
    return this.turn;
  }
  add(b: Block) {
    if (b.kind === "user" || b.kind === "command") {
      this.turn = null;
      this.ensureTurn().body.append(b.kind === "user" ? userEl(b) : commandEl(b));
      this.run = null;
      return;
    }
    const turn = this.ensureTurn();
    if (b.kind === "text") {
      turn.body.append(prose(b.text));
      turn.texts.push(b.text);
      turn.copy.hidden = false;
      this.run = null;
    } else if (b.kind === "tool" && isAgent(b)) {
      const row = agentRow(b);
      built.set(b.id, row);
      turn.body.append(row);
      this.run = null;
    } else if (b.kind === "tool" || b.kind === "thinking") {
      if (!this.run) {
        this.run = new Run();
        turn.body.append(this.run.el);
      }
      this.run.add(b);
    } else if (b.kind === "notice") {
      if (b.tone === "duration") {
        turn.dur.textContent = b.text;
        return;
      }
      turn.body.append(noticeEl(b));
      this.run = null;
    }
  }
}

function userEl(b: Extract<Block, { kind: "user" }>) {
  const wrap = h("div", "user");
  if (b.from) wrap.append(h("div", "user-from", `Message from ${b.from}`));
  const bubble = h("div", "bubble");
  bubble.textContent = b.text;
  if (b.images) bubble.append(h("span", "chip", b.images === 1 ? "1 image" : `${b.images} images`));
  wrap.append(bubble);
  if (b.text.length > 1500 || lines(b.text) > 24) {
    bubble.classList.add("clamped");
    const more = h("button", "more", "Show more");
    more.type = "button";
    more.addEventListener("click", () => {
      const c = bubble.classList.toggle("clamped");
      more.textContent = c ? "Show more" : "Show less";
    });
    wrap.append(more);
  }
  return wrap;
}

function commandEl(b: Extract<Block, { kind: "command" }>) {
  const wrap = h("div", "user");
  const pill = h("div", "command");
  pill.append(h("span", "command-name", b.name), h("span", "command-args", b.args));
  wrap.append(pill);
  return wrap;
}

function noticeEl(b: Extract<Block, { kind: "notice" }>) {
  if (b.tone === "compact") {
    const d = h("div", "divider");
    d.append(h("span", "", b.text));
    return d;
  }
  if (b.tone === "output") return preEl(b.text, "notice-out");
  return h("div", `notice ${b.tone}`, b.text);
}

// ---------------------------------------------------------------- applying ops

let bottom: Appender | null = null;
let earlier: HTMLButtonElement | null = null;

const atBottom = () => {
  const s = document.scrollingElement!;
  return s.scrollHeight - s.scrollTop - s.clientHeight < 120;
};
const toBottom = () => window.scrollTo({ top: document.scrollingElement!.scrollHeight });
// Whether the reader is at the bottom, as of their last scroll. Content keeps growing after a render
// (fonts, diagrams, turns sized lazily by content-visibility), so a reader there is kept there.
let stuck = true;
new ResizeObserver(() => {
  if (stuck) toBottom();
}).observe(main);
addEventListener("resize", () => stuck && toBottom()); // the Herdr web view starts at zero height

function clear() {
  blocks = [];
  results.clear();
  built.clear();
  runOf.clear();
  main.replaceChildren();
  bottom = new Appender(main);
  earlier = null;
  rendered = 0;
}

/** Index of the first block of the turn `turns` turns back from `end`. */
function turnStart(end: number, turns: number) {
  let k = end;
  while (k > 0 && turns > 0) {
    k--;
    if (blocks[k]!.kind === "user" || blocks[k]!.kind === "command") turns--;
  }
  return k;
}

function showEarlier() {
  const start = turnStart(rendered, TURNS_PER_PAGE);
  const frag = document.createDocumentFragment();
  const a = new Appender(frag);
  for (let k = start; k < rendered; k++) a.add(blocks[k]!);
  const s = document.scrollingElement!;
  const before = s.scrollHeight;
  earlier!.after(frag);
  rendered = start;
  if (!rendered) earlier!.remove();
  else earlier!.textContent = earlierLabel();
  s.scrollTop += s.scrollHeight - before;
}
const earlierLabel = () => {
  const n = blocks.slice(0, rendered).filter((b) => b.kind === "user" || b.kind === "command").length;
  return n ? `Show ${Math.min(n, TURNS_PER_PAGE)} earlier turns (${n} more)` : "Show earlier messages";
};

function apply(reset: boolean, ops: Op[]) {
  const stick = reset || stuck;
  if (reset) clear();
  const fresh: Block[] = [];
  for (const o of ops) {
    if (o.op === "block") fresh.push(o.block);
    else {
      results.set(o.id, { text: o.text, isError: o.isError });
      if (!reset) refreshTool(o.id);
    }
  }
  const first = blocks.length;
  blocks.push(...fresh);
  for (const b of fresh) if (b.kind === "user") settle(b);
  if (reset) {
    rendered = turnStart(blocks.length, TURNS_PER_PAGE);
    if (rendered) {
      earlier = h("button", "earlier", "");
      earlier.type = "button";
      earlier.textContent = earlierLabel();
      earlier.addEventListener("click", showEarlier);
      main.append(earlier);
    }
    for (let k = rendered; k < blocks.length; k++) bottom!.add(blocks[k]!);
  } else for (let k = first; k < blocks.length; k++) bottom!.add(blocks[k]!);
  if (stick) {
    stuck = true;
    toBottom();
  }
  else if (fresh.length) jump.classList.add("new");
  syncJump();
}

function refreshTool(id: string) {
  runOf.get(id)?.update();
  const row = built.get(id);
  if (!row) return;
  if (row.classList.contains("agent")) return (row as any).sync?.();
  const r = results.get(id);
  row.classList.toggle("failed", !!r?.isError);
  row.classList.toggle("pending", !r);
  const body = row.querySelector(".tool-body");
  if (body) {
    const b = blocks.find((x) => x.kind === "tool" && x.id === id) as ToolBlock | undefined;
    if (b) body.replaceWith(toolBody(b));
  }
}

function syncJump() {
  const show = !atBottom();
  jump.hidden = !show;
  if (!show) jump.classList.remove("new");
}
addEventListener(
  "scroll",
  () => {
    stuck = atBottom();
    syncJump();
  },
  { passive: true },
);
jump.addEventListener("click", () => {
  window.scrollTo({ top: document.scrollingElement!.scrollHeight, behavior: "smooth" });
});

// ---------------------------------------------------------------- copy

async function copyText(text: string, btn: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  const old = btn.textContent;
  btn.textContent = "Copied";
  btn.classList.add("done");
  setTimeout(() => {
    btn.textContent = old;
    btn.classList.remove("done");
  }, 1200);
}
document.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-copy-code]");
  const code = btn?.closest(".code")?.querySelector("code");
  if (btn && code) copyText(code.textContent ?? "", btn);
});

// ---------------------------------------------------------------- header

const STATUS: Record<string, [string, string]> = {
  working: ["Working", "working"],
  blocked: ["Needs input", "blocked"],
  done: ["Done", "idle"],
  idle: ["Idle", "idle"],
  error: ["Error", "error"],
};
let mtime = 0;
const metaEl = $("meta");
const parts = { status: h("span", "pill"), cwd: h("span", "meta-cwd"), term: h("span", "meta-term"), ago: h("span", "meta-ago"), guess: h("span", "pill guess", "guessed session") };
parts.guess.title = "This terminal's Claude session started before the hook was installed, so the newest transcript in its folder is shown. Restart or /clear the session to make it exact.";

function ago() {
  if (!mtime) return (parts.ago.textContent = "");
  const s = Math.max(0, Math.round((Date.now() - mtime) / 1000));
  parts.ago.textContent = s < 5 ? "updated just now" : s < 60 ? `updated ${s}s ago` : s < 3600 ? `updated ${Math.round(s / 60)}m ago` : `updated ${Math.round(s / 3600)}h ago`;
}

function session(terminal: string) {
  metaEl.replaceChildren(parts.status, parts.term, parts.cwd, parts.ago);
  parts.term.textContent = terminal;
  parts.status.hidden = true;
  const handlers: Record<string, (data: any) => void> = {};
  follow(`/api/t/${terminal}/live`, (event, data) => handlers[event]?.(data));
  handlers.session = (s) => {
    cwd = s.cwd ?? "";
    parts.cwd.textContent = rel(cwd) || cwd;
    parts.cwd.title = s.path;
    if (s.guess) metaEl.append(parts.guess);
    else parts.guess.remove();
    for (const p of pending.splice(0)) p.el.remove();
    clear();
  };
  handlers.ops = ({ reset, ops }) => {
    apply(reset, ops);
    if (!blocks.length) main.replaceChildren(h("div", "empty", "No messages yet."));
    else main.querySelector(".empty")?.remove();
  };
  handlers.meta = (m) => {
    const title = m.title || m.where || terminal;
    $("title").textContent = title;
    document.title = title;
    mtime = m.mtime;
    ago();
    const [label, cls] = STATUS[m.status] ?? ["", ""];
    parts.status.hidden = !label;
    parts.status.textContent = label;
    parts.status.className = `pill status ${cls}`;
    document.body.classList.toggle("working", m.status === "working");
    composer.gate(m.input);
  };
  handlers.hello = ({ token }) => {
    composer.token = token;
    composer.sync();
  };
  composer.start(terminal);
  setInterval(ago, 1000);
}

// ---------------------------------------------------------------- composer

type Pending = { el: HTMLElement; text: string; at: number };
const pendingEl = $("pending");
const pending: Pending[] = [];
const norm = (s: string) => s.replace(/\r\n/g, "\n").trim();

/** A sent message stays at the bottom, marked sent or queued, until the transcript has it. */
function settle(b: Extract<Block, { kind: "user" }>) {
  const at = b.ts ? Date.parse(b.ts) : Date.now();
  const k = pending.findIndex((p) => p.text === norm(b.text) && at >= p.at - 5000);
  if (k < 0) return;
  pending[k]!.el.remove();
  pending.splice(k, 1);
}

const composer = {
  token: "",
  terminal: "",
  ok: false,
  reason: "",
  sending: false,
  input: $("input") as HTMLTextAreaElement,
  send: $("send") as HTMLButtonElement,
  note: $("note"),

  start(terminal: string) {
    this.terminal = terminal;
    $("dock").hidden = false;
    const ta = this.input;
    ta.addEventListener("input", () => {
      this.autosize();
      this.sync();
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        // In the popup an empty field lets Esc through to close it; with text, Esc only leaves the field.
        if (ta.value) {
          e.preventDefault();
          ta.blur();
        }
        return;
      }
      e.stopPropagation(); // typing never reaches the page's own shortcuts
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.submit();
      }
    });
    $("composer").addEventListener("submit", (e) => {
      e.preventDefault();
      this.submit();
    });
    const dock = $("dock");
    new ResizeObserver(() => document.documentElement.style.setProperty("--dock", `${dock.offsetHeight}px`)).observe(dock);
    this.sync();
  },

  autosize() {
    const ta = this.input;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, parseFloat(getComputedStyle(ta).lineHeight) * 8 + 20)}px`;
  },

  gate(g: { ok: boolean; reason?: string } | undefined) {
    if (!g) return;
    this.ok = g.ok;
    this.reason = g.ok ? "" : (g.reason ?? "");
    this.sync();
  },

  sync(error = "") {
    const ready = this.ok && !!this.token && !this.sending;
    this.send.disabled = !ready || !this.input.value.trim();
    this.note.classList.toggle("blocked", !this.ok || !!error);
    this.note.textContent = error || (this.sending ? "Sending…" : !this.ok ? this.reason : "Enter to send · Shift+Enter for a new line");
  },

  async submit() {
    const text = this.input.value;
    if (!text.trim() || !this.ok || !this.token || this.sending) return;
    this.sending = true;
    this.sync();
    let error = "";
    try {
      const r = await fetch(`/api/t/${this.terminal}/send`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-claude-view-token": this.token },
        body: JSON.stringify({ text }),
      });
      const j = await r.clone().json().catch(() => null);
      if (r.ok && j?.ok) {
        this.input.value = "";
        this.autosize();
        this.addPending(text, j.working ? "Queued: Claude reads it after this step" : "Sent");
      } else error = j?.reason ?? ((await r.text()) || `Couldn't send (${r.status})`);
    } catch {
      error = "Couldn't reach the server";
    }
    this.sending = false;
    this.sync(error);
  },

  addPending(text: string, label: string) {
    const wrap = h("div", "user pending-msg");
    const bubble = h("div", "bubble");
    bubble.textContent = text;
    wrap.append(bubble, h("div", "pending-label", label));
    pendingEl.append(wrap);
    pending.push({ el: wrap, text: norm(text), at: Date.now() });
    stuck = true;
    toBottom();
  },
};

/** The terminal's live feed, reconnecting a second after a drop (say, a server restart). */
function follow(url: string, on: (event: string, data: unknown) => void) {
  const ws = new WebSocket(new URL(url, location.href).href.replace(/^http/, "ws"));
  ws.onmessage = (e) => {
    const { event, data } = JSON.parse(e.data);
    on(event, data);
  };
  ws.onclose = () => setTimeout(() => follow(url, on), 1000);
}

// ---------------------------------------------------------------- index

async function index() {
  document.body.classList.add("index");
  const list = h("div", "terminals");
  main.replaceChildren(list);
  const load = async () => {
    const ts: any[] = await fetch("/api/terminals")
      .then((r) => r.json())
      .catch(() => []);
    list.replaceChildren();
    if (!ts.length) list.append(h("div", "empty", "No Claude Code agents are running in Herdr."));
    for (const t of ts) {
      const a = h("a", "terminal");
      a.href = `/t/${t.address}`;
      const [label, cls] = STATUS[t.status] ?? [t.status ?? "", ""];
      const top = h("div", "terminal-top");
      top.append(h("span", "terminal-name", t.name || t.where || t.address));
      if (label) top.append(h("span", `pill status ${cls}`, label));
      const sub = h("div", "terminal-sub");
      sub.append(h("span", "", t.address), h("span", "", rel(t.cwd)));
      a.append(top, sub);
      list.append(a);
    }
  };
  await load();
  setInterval(load, 5000);
}

// In the popup (Herdr dialog) the page has the keyboard, so Esc has to close the dialog from here.
const overlay = new URLSearchParams(location.search).get("overlay");
if (overlay)
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented) fetch(`/api/overlay/${encodeURIComponent(overlay)}/close`, { method: "POST" });
  });

const id = location.pathname.match(/^\/t\/([A-Za-z0-9_-]+)/)?.[1];
if (id) session(id);
else index();
