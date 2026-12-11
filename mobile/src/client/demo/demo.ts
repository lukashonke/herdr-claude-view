// A fake connection that runs the whole app on invented data (data.ts): "Try the demo" on the
// Pair screen, and how screens are built and screenshotted without a bridge. It behaves like the
// bridge: watch sends the latest turns with a history cursor, writes change agent state, and one
// agent (t2) keeps working on a timer so live updates can be seen.
import { RequestError, type AttachResult, type Connection, type ConnectionSink, type PictureFile, type PictureSource } from "../connection";
import type { ActionResult, AgentState, AnswerBody, ManageBody, AgentSummary, Gate, KeyName, Op, OpsPage, Screen, SessionMeta, Sidebar } from "../protocol";
import { TurnBuilder, type Turn } from "./build";
import { CHAT_DRAFTS, CHAT_PAGE_TURNS, CHAT_PROMPTS, chatDemoAgents, chatDemoSessions, DRAFT_REASON, type DemoDraft, UNCONFIRMED_REASON, UNSENT_REASON } from "./chatDemo";
import { crowdAgents, DEMO_MACHINE, DEMO_PROMPTS, DEMO_QUESTIONS, demoAgents, demoScreen, demoSessions, demoSidebar } from "./data";
import { DemoDialog } from "./dialog";
import { ledgerTurn } from "./liveLedger";
import { DEMO_MAX_BYTES } from "./pictures";
import type { FoldersResult, NewSpaceResult, NewTerminalResult } from "../connection";
import type { Feature } from "../protocol";
import { demoFolders, demoSpace } from "./folders";
import { CLAUDE_STARTS_MS, nextShellId, SHELL_ARRIVES_MS, shellAgent, shellScreen, startsClaude } from "./shells";

/** The demo plays a current bridge. */
const DEMO_FEATURES: readonly Feature[] = ["pictures", "terminals", "app", "spaces", "manage"];
/** Turns per page, smaller than the bridge's default so paging shows up in the demo. */
const PAGE_TURNS = 2;
const LIVE_STEP_MS = 2600;
const LATENCY_MS = 180;
/** The bridge presses an answer's key after herdr's quiet wait; the dialog closes this much later. */
const ANSWER_SETTLE_MS = 1500;
/** A step of a dialog with several questions redraws sooner than a dialog is taken. */
const STEP_SETTLE_MS = 500;
const MANAGE_SETTLE_MS = 400;

/** How long a demo upload takes. */
const UPLOAD_MS = 1200;
const UPLOAD_STEPS = 6;

/** What the hidden demo controls can stage, for screenshots of the inbox's states. */
export type DemoScenario = "offline" | "denied" | "empty" | "crowd" | "slow-start" | "switch-workspace" | "no-sidebar";

interface DemoSession {
  turns: Turn[];
  pendingTool?: string;
}

export class DemoConnection implements Connection {
  readonly kind = "demo" as const;
  private agents: AgentSummary[] = [];
  /** The invented desktop sidebar; null as from a bridge that can't read the Herdr app's state. */
  private sidebar: Sidebar | null = null;
  private sessions: Record<string, DemoSession> = {};
  private readonly watched = new Map<string, number>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private live: ReturnType<typeof setInterval> | null = null;
  private liveTurn = 0;
  /** Lines sent from the Screen view to programs other than Claude Code, per terminal. */
  private readonly typed = new Map<string, string[]>();
  private liveStep = 0;
  private running = false;
  private offline = false;
  private startDelayMs = 350;
  /** Terminals whose Claude input box holds text (after an interrupt), and the text: their gate
   *  is closed until it is cleared or a message is sent over it. */
  private drafts = new Map<string, DemoDraft>();
  /** Answers pressed but not yet taken by the dialog. */
  private answering = new Set<string>();
  /** Dialogs with several questions that are being answered, per terminal. */
  private readonly dialogs = new Map<string, DemoDialog>();
  /** Pictures attached in this run: id -> the file on the phone. */
  private readonly attached = new Map<string, string>();
  private uploads = 0;
  private pictureSends = 0;
  /** Files whose first upload was made to fail, so the failed state can be seen. */
  private readonly failedOnce = new Set<string>();
  /** Terminals started from the phone (newTerminal). */
  private readonly shells = new Set<string>();

  constructor(
    private readonly sink: ConnectionSink,
    private readonly opts: {
      liveUpdates?: boolean;
      latencyMs?: number;
      /** Where the demo transcripts' pictures load from (bundled files), by id. */
      pictures?: Readonly<Record<string, PictureSource>>;
      uploadMs?: number;
    } = {},
  ) {}

  start() {
    if (this.running) return;
    this.running = true;
    const now = Date.now();
    this.agents = [...demoAgents(now), ...chatDemoAgents(now)];
    this.sidebar = demoSidebar(now);
    this.sessions = { ...demoSessions(now), ...chatDemoSessions(now) };
    this.drafts = new Map(Object.entries(CHAT_DRAFTS));
    this.sink.status({ kind: "connecting", attempt: 0 });
    this.later(this.startDelayMs, () => {
      this.sink.status({ kind: "online", machine: DEMO_MACHINE, server: "demo", features: DEMO_FEATURES, since: Date.now() });
      this.emitAgents();
      this.sink.sidebar(this.sidebar);
      for (const terminal of this.watched.keys()) this.sendSession(terminal);
      if (this.opts.liveUpdates !== false) this.live = setInterval(() => this.tick(), LIVE_STEP_MS);
    });
  }

  stop() {
    this.running = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    if (this.live) clearInterval(this.live);
    this.live = null;
    this.sink.status({ kind: "idle" });
  }

  reconnectNow() {
    if (this.running && this.offline) this.comeBack(1);
  }

  /**
   * Stage a state for screenshots (long-press the Demo badge in the inbox): lose the link (it
   * comes back on its own after 12 s, or on reconnectNow), refuse the pairing, empty or crowd the
   * list, or start over slowly (the caller clears the stores first, so skeleton rows show).
   */
  simulate(scenario: DemoScenario) {
    const now = Date.now();
    switch (scenario) {
      case "offline": {
        this.offline = true;
        const retryAt = now + 12_000;
        this.sink.status({ kind: "offline", reason: `Can't reach ${DEMO_MACHINE}`, attempt: 1, retryAt });
        this.later(12_000, () => this.offline && this.comeBack(1));
        return;
      }
      case "denied":
        this.sink.status({ kind: "denied", reason: "The pairing token was replaced on the computer. Pair the app again." });
        return;
      case "empty":
        this.agents = [];
        this.emitAgents();
        return;
      case "crowd":
        this.agents = [...demoAgents(now), ...crowdAgents(now, 200)];
        this.emitAgents();
        return;
      case "switch-workspace":
        // As when the owner switches workspaces on the Mac.
        if (this.sidebar) this.sidebar = { ...this.sidebar, current: this.sidebar.current === "default" ? "personal" : "default" };
        this.sink.sidebar(this.sidebar);
        return;
      case "no-sidebar":
        this.sidebar = null;
        this.sink.sidebar(null);
        return;
      case "slow-start":
        this.stop();
        this.startDelayMs = 6000;
        this.start();
        this.startDelayMs = 350;
        return;
    }
  }

  private comeBack(attempt: number) {
    this.offline = false;
    this.sink.status({ kind: "connecting", attempt });
    this.later(700, () => {
      this.sink.status({ kind: "online", machine: DEMO_MACHINE, server: "demo", features: DEMO_FEATURES, since: Date.now() });
      this.emitAgents();
      this.sink.sidebar(this.sidebar);
    });
  }

  watch(terminal: string): () => void {
    this.watched.set(terminal, (this.watched.get(terminal) ?? 0) + 1);
    if (this.running && this.watched.get(terminal) === 1) this.later(120, () => this.sendSession(terminal));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const n = (this.watched.get(terminal) ?? 1) - 1;
      if (n > 0) this.watched.set(terminal, n);
      else this.watched.delete(terminal);
    };
  }

  async history(terminal: string, before: string): Promise<OpsPage> {
    await this.delay();
    const s = this.sessions[terminal];
    const end = Number(before.replace("turn:", ""));
    if (!s || !Number.isInteger(end)) throw new Error("Unknown history cursor");
    const start = Math.max(0, end - this.pageTurns(terminal));
    return { ops: s.turns.slice(start, end).flat(), earlier: start > 0 ? `turn:${start}` : null };
  }

  async screen(terminal: string): Promise<Screen> {
    await this.delay();
    const agent = this.agent(terminal);
    if (agent && this.shells.has(terminal)) return shellScreen(agent, this.typed.get(terminal) ?? []);
    const screen = demoScreen(terminal, agent?.title ?? terminal, !!agent?.chat);
    const typed = this.typed.get(terminal);
    if (!typed?.length) return screen;
    // Lines sent from the Screen view show above the program's prompt line.
    const rows = screen.text.split("\n");
    let at = rows.length;
    while (at > 0 && !rows[at - 1]!.trim()) at--;
    rows.splice(Math.max(0, at - 1), 0, ...typed.slice(-6).flatMap((t) => [`› ${t}`, ""]));
    return { ...screen, text: rows.slice(0, Math.max(screen.rows, rows.length)).join("\n"), rows: Math.max(screen.rows, rows.length) };
  }

  async send(terminal: string, text: string, opts?: { overDraft?: boolean; attachments?: string[] }): Promise<Gate> {
    await this.delay();
    const agent = this.agent(terminal);
    const attachments = opts?.attachments ?? [];
    if (attachments.length) {
      if (agent && !agent.chat) return { ok: false, reason: "Pictures can only go to Claude Code" };
      if (attachments.length > 4) return { ok: false, reason: "At most 4 pictures go with one message" };
      // As the bridge: 404 for an id it no longer has (kept 7 days).
      if (attachments.some((id) => !this.attached.has(id))) throw new RequestError("A picture is no longer on the computer. Tap it to upload it again.", 404);
    } else if (!text.trim()) return { ok: false, reason: "The message is empty" };
    // Claude Code started in a phone's terminal: the first message makes its transcript, the chat.
    if (agent && !agent.chat && agent.program === "claude-code" && this.shells.has(terminal)) this.firstTranscript(terminal);
    // Programs other than Claude Code get herdr's own guards only, as on the bridge.
    if (agent && !this.agent(terminal)?.chat) {
      if (agent.state === "blocked") return { ok: false, reason: "The program is waiting for an answer in the terminal" };
      this.typed.set(terminal, [...(this.typed.get(terminal) ?? []), text]);
      return { ok: true, working: agent.state === "working" };
    }
    const draft = this.drafts.get(terminal);
    const gate = this.gate(terminal, opts?.overDraft);
    if (!gate.ok) return gate;
    // As on the bridge: a send replaces a suggestion, and is appended to typed text.
    this.drafts.delete(terminal);
    const body = opts?.overDraft && draft && !draft.suggestion ? draft.text + text : text;
    // The bridge's two "don't send again" answers. Every fourth picture send went, but the bridge
    // couldn't confirm it (the box changed at the desktop). Every other second one lost its Enter,
    // as Claude Code can while it shrinks a big picture: it waits in the box, and Enter sends it.
    const nth = attachments.length ? ++this.pictureSends : 0;
    if (nth && nth % 4 === 0) {
      this.deliverTurn(terminal, body, text, attachments);
      return { ok: false, reason: UNCONFIRMED_REASON, unconfirmed: true };
    }
    if (nth && nth % 2 === 0) {
      const tokens = attachments.map((_, i) => `[Image #${i + 1}]`).join(" ");
      this.drafts.set(terminal, { text: `${tokens} ${body}`.trim(), suggestion: false, unsent: { text: body, attachments } });
      if (this.watched.has(terminal)) this.sink.meta(terminal, this.meta(terminal));
      return { ok: false, reason: UNSENT_REASON, unsent: true };
    }
    this.deliverTurn(terminal, body, text, attachments);
    return { ok: true, working: gate.working };
  }

  /** The user turn and the demo's reply. `text`: what the reply quotes. */
  private deliverTurn(terminal: string, body: string, text: string, attachments: string[]) {
    const t = new TurnBuilder(Date.now());
    t.user(body, undefined, { attachments });
    this.append(terminal, t.ops, true);
    const looked = attachments.length === 1 ? "look at the picture and " : attachments.length ? `look at the ${attachments.length} pictures and ` : "";
    this.setState(terminal, "working", { msg: "Thinking" });
    this.later(1200, () => this.append(terminal, new TurnBuilder(Date.now()).thinking(1100).ops));
    this.later(2600, () => {
      const ask = text.trim() ? `:\n\n> ${text}` : ".";
      this.append(terminal, new TurnBuilder(Date.now()).text(`This is the demo, so nothing ran. On a real machine Claude would now ${looked}work on it${ask}`).notice("Worked for 3s", "duration").ops);
      this.setState(terminal, "done", { msg: null, unread: true, preview: "This is the demo, so nothing ran." });
    });
  }

  async attach(terminal: string, file: PictureFile, onProgress?: (fraction: number) => void): Promise<AttachResult> {
    await this.delay();
    const agent = this.agent(terminal);
    if (!agent) return { ok: false, reason: "No such terminal" };
    if (!agent.chat) return { ok: false, reason: "Pictures can only go to Claude Code" };
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return { ok: false, reason: "Only PNG, JPEG, WebP and GIF pictures can be sent" };
    if (file.bytes > DEMO_MAX_BYTES) return { ok: false, reason: "The picture is bigger than 10 MB" };
    // Every third new picture fails once, so the failed state and its retry can be seen.
    const failNow = !this.failedOnce.has(file.uri) && ++this.uploads % 3 === 0;
    const ms = this.opts.uploadMs ?? UPLOAD_MS;
    const steps = failNow ? UPLOAD_STEPS / 2 : UPLOAD_STEPS;
    for (let i = 1; i <= steps; i++) {
      // A plain timer: later() drops its callback once the connection stops, which would leave
      // the upload waiting forever.
      await new Promise<void>((res) => setTimeout(res, ms / UPLOAD_STEPS));
      if (!this.running) return { ok: false, reason: "The connection to the computer was closed" };
      onProgress?.(i / UPLOAD_STEPS);
    }
    if (failNow) {
      this.failedOnce.add(file.uri);
      return { ok: false, reason: "The connection dropped during the upload" };
    }
    const id = `demo-a${this.attached.size + 1}`;
    this.attached.set(id, file.uri);
    return { ok: true, picture: { id, bytes: file.bytes, type: file.type } };
  }

  /** Whether a phone file is one this demo "computer" holds and shows the sent picture from (a
   *  real bridge keeps its own copy): the app's picture cleanup must leave it. */
  holdsFile(uri: string): boolean {
    for (const held of this.attached.values()) if (held === uri) return true;
    return false;
  }

  pictureSource(id: string): PictureSource | null {
    const uri = this.attached.get(id);
    return uri ? { uri } : (this.opts.pictures?.[id] ?? null);
  }

  async interrupt(terminal: string): Promise<ActionResult> {
    await this.delay();
    const a = this.agent(terminal);
    if (!a || a.state !== "working") return { ok: false, reason: "The agent is not working" };
    this.append(terminal, new TurnBuilder(Date.now()).notice("Interrupted").ops);
    // Claude Code puts the interrupted prompt back into its input box.
    this.drafts.set(terminal, { text: lastUserText(this.sessions[terminal]?.turns) ?? "the interrupted prompt", suggestion: false });
    this.setState(terminal, "idle", { msg: null });
    return { ok: true };
  }

  async answer(terminal: string, answer: AnswerBody): Promise<ActionResult> {
    await this.delay();
    const meta = this.meta(terminal);
    if (!meta.prompt || this.answering.has(terminal)) return { ok: false, reason: "The dialog changed. Look at it again." };
    const prompt = meta.prompt;
    const dialog = this.dialogs.get(terminal);
    if (dialog) {
      // Several questions: each answer brings the next step, the review ends it.
      const r = dialog.apply(answer);
      if (!r.ok) return r;
      this.answering.add(terminal);
      this.later(STEP_SETTLE_MS, () => {
        this.answering.delete(terminal);
        if (r.end === "cancel") {
          this.dialogs.delete(terminal);
          this.setState(terminal, "idle", { msg: null, kind: null });
        } else if (r.end === "submit") {
          const label = dialog.summary().split("\n").map((l) => l.replace(/^.*?: +/, "")).join("; ");
          this.dialogs.delete(terminal);
          this.settleAnswer(terminal, prompt, "submit", label);
        } else if (this.watched.has(terminal)) this.sink.meta(terminal, this.meta(terminal));
      });
      return { ok: true };
    }
    if ("move" in answer) return { ok: false, reason: "This dialog has one step" };
    const chosen = prompt.options.find((o) => o.id === answer.option);
    if (!chosen) return { ok: false, reason: "The dialog changed. Look at it again." };
    if (!!chosen.input !== (answer.text !== undefined) || (chosen.input && !answer.text)) return { ok: false, reason: chosen.input ? "This option takes text" : "This option takes no text" };
    this.answering.add(terminal);
    this.later(ANSWER_SETTLE_MS, () => {
      this.answering.delete(terminal);
      if (chosen.input) this.settleFeedback(terminal, answer.text!);
      else this.settleAnswer(terminal, prompt, chosen.id, chosen.label);
    });
    return { ok: true };
  }

  /** Free text instead of an approval: Claude takes it as the next instruction. */
  private settleFeedback(terminal: string, text: string) {
    this.append(terminal, new TurnBuilder(Date.now()).user(text).text("Understood. I'll change the plan and show it again.").ops);
    this.setState(terminal, "working", { msg: "Revising the plan", kind: null });
    this.later(2600, () => {
      this.append(terminal, new TurnBuilder(Date.now()).text("The plan is updated: the legacy scorer stays for four weeks instead of two.").notice("Worked for 38s", "duration").ops);
      this.setState(terminal, "done", { msg: null, unread: true, preview: "The plan is updated." });
    });
  }

  async manageSpace(space: string, body: ManageBody): Promise<ActionResult> {
    await this.delay();
    if (!this.running || this.offline) return { ok: false, reason: "Not connected to the computer" };
    if (!this.sidebar?.spaces.some((s) => s.id === space)) return { ok: false, reason: "That space isn't open on the computer any more" };
    this.later(MANAGE_SETTLE_MS, () => {
      if (!this.sidebar) return;
      if (body.op === "rename") {
        this.sidebar = { ...this.sidebar, spaces: this.sidebar.spaces.map((s) => (s.id === space ? { ...s, name: body.name || "untitled" } : s)) };
        this.agents = this.agents.map((a) => (a.spaceId === space ? { ...a, space: body.name || "untitled" } : a));
      } else {
        this.sidebar = { ...this.sidebar, spaces: this.sidebar.spaces.filter((s) => s.id !== space).map((s) => (s.worktreeOf === space ? { ...s, worktreeOf: null } : s)) };
        const gone = this.agents.filter((a) => a.spaceId === space).map((a) => a.terminal);
        this.agents = this.agents.filter((a) => a.spaceId !== space);
        for (const t of gone) if (this.watched.has(t)) this.sink.unavailable(t, "This terminal was closed");
      }
      this.sink.sidebar(this.sidebar);
      this.emitAgents();
    });
    return { ok: true };
  }

  async manageTab(terminal: string, body: ManageBody): Promise<ActionResult> {
    await this.delay();
    if (!this.running || this.offline) return { ok: false, reason: "Not connected to the computer" };
    if (!this.agent(terminal)) return { ok: false, reason: "This terminal isn't in a tab on the computer" };
    this.later(MANAGE_SETTLE_MS, () => {
      if (body.op === "rename") this.patch(terminal, { tab: body.name || null });
      else {
        // Its helpers run in tabs of their own: they stay, without a parent.
        this.agents = this.agents.filter((a) => a.terminal !== terminal).map((a) => (a.parent === terminal ? { ...a, parent: null } : a));
        this.emitAgents();
        if (this.watched.has(terminal)) this.sink.unavailable(terminal, "This terminal was closed");
      }
    });
    return { ok: true };
  }

  private settleAnswer(terminal: string, prompt: NonNullable<SessionMeta["prompt"]>, option: string, label: string) {
    if (prompt === CHAT_PROMPTS[terminal]) {
      if (option === "no") {
        this.setState(terminal, "idle", { msg: null, kind: null });
        return;
      }
      this.append(terminal, new TurnBuilder(Date.now()).text("Starting with the scorer.").tool("Read", { file_path: "/Users/demo/docs/search/rank.ts" }).ops);
      this.setState(terminal, "working", { msg: "Reading search/rank.ts", kind: null });
      return;
    }
    if (prompt.kind === "question") {
      this.append(terminal, new TurnBuilder(Date.now()).text(`Going with **${label}**.`).ops);
      this.setState(terminal, "working", { msg: "Thinking", kind: null });
      this.later(2600, () => {
        this.append(terminal, new TurnBuilder(Date.now()).text("Done. Lookups now take 4 ms at p95.").notice("Worked for 1m 12s", "duration").ops);
        this.setState(terminal, "done", { msg: null, unread: true, preview: "Done. Lookups now take 4 ms at p95." });
      });
      return;
    }
    const s = this.sessions[terminal];
    const tool = s?.pendingTool;
    if (s) s.pendingTool = undefined;
    if (option === "no") {
      if (tool) this.append(terminal, [{ op: "result", id: tool, text: "The user doesn't want to proceed with this tool use.", isError: true }]);
      this.setState(terminal, "idle", { msg: null, kind: null });
      return;
    }
    this.setState(terminal, "working", { msg: "Running npm test", kind: null });
    this.later(1800, () => {
      if (tool) this.append(terminal, [{ op: "result", id: tool, text: " ✓ applies a percent coupon before shipping (3 ms)\n ✓ applies a fixed coupon (1 ms)\n ✓ free shipping uses the discounted subtotal (1 ms)\n\nTests: 3 passed", isError: false }]);
    });
    this.later(3400, () => {
      this.append(terminal, new TurnBuilder(Date.now()).text("All three checkout tests pass. Coupons apply again, and free shipping now uses the discounted subtotal.").notice("Worked for 4m 2s", "duration").ops);
      this.setState(terminal, "done", { msg: null, unread: true, preview: "All three checkout tests pass." });
    });
  }

  async keys(terminal: string, keys: KeyName[]): Promise<ActionResult> {
    await this.delay();
    // Esc twice clears Claude's input box.
    if (keys.join(",") === "esc,esc" && this.clearTyped(terminal) && this.watched.has(terminal)) this.sink.meta(terminal, this.meta(terminal));
    // Enter submits a picture message left in the box.
    const unsent = this.drafts.get(terminal)?.unsent;
    if (keys.join(",") === "enter" && unsent) {
      this.drafts.delete(terminal);
      this.deliverTurn(terminal, unsent.text, unsent.text, unsent.attachments);
    }
    return { ok: true };
  }

  async clearDraft(terminal: string): Promise<ActionResult> {
    await this.delay();
    if (this.agent(terminal)?.state === "working") return { ok: false, reason: "Claude is working; Esc would interrupt it" };
    // As on the bridge: typed text goes; a suggestion stays (the box is empty already).
    if (this.clearTyped(terminal) && this.watched.has(terminal)) this.sink.meta(terminal, this.meta(terminal));
    return { ok: true };
  }

  private clearTyped(terminal: string): boolean {
    return !this.drafts.get(terminal)?.suggestion && this.drafts.delete(terminal);
  }

  async seen(terminal: string): Promise<ActionResult> {
    await this.delay();
    this.patch(terminal, { unread: false });
    return { ok: true };
  }

  async newTerminal(space: string, opts?: { run?: string; name?: string }): Promise<NewTerminalResult> {
    await this.delay();
    if (!this.running || this.offline) return { ok: false, reason: "Not connected to the computer" };
    const sp = this.sidebar?.spaces.find((x) => x.id === space);
    if (!sp) return { ok: false, reason: "That space isn't open on the computer" };
    if (opts?.name && this.agents.some((a) => a.tab === opts.name && this.shells.has(a.terminal))) return { ok: false, reason: `A terminal named ${opts.name} is already running` };
    const terminal = nextShellId(this.agents, this.shells);
    this.shells.add(terminal);
    // As on the bridge: the answer first, the row with a later agents frame.
    this.later(SHELL_ARRIVES_MS, () => {
      this.agents = [...this.agents, shellAgent(terminal, sp, this.agents, opts?.name, Date.now())];
      this.emitAgents();
      if (!opts?.run) return;
      this.typed.set(terminal, [opts.run]);
      if (startsClaude(opts.run)) this.later(CLAUDE_STARTS_MS, () => this.patch(terminal, { program: "claude-code", since: Date.now() }));
    });
    return { ok: true, terminal };
  }

  async folders(path?: string): Promise<FoldersResult> {
    await this.delay();
    if (!this.running || this.offline) return { ok: false, reason: "Not connected to the computer" };
    const folders = demoFolders(path);
    return folders ? { ok: true, folders } : { ok: false, reason: "No such folder on the computer" };
  }

  async newSpace(folder: string, opts?: { name?: string; run?: string }): Promise<NewSpaceResult> {
    await this.delay();
    if (!this.running || this.offline) return { ok: false, reason: "Not connected to the computer" };
    if (!demoFolders(folder)) return { ok: false, reason: "No such folder on the computer" };
    const terminal = nextShellId(this.agents, this.shells);
    this.shells.add(terminal);
    const space = demoSpace(this.shells.size, folder, opts?.name, this.sidebar?.current ?? "default");
    // As on the bridge: the answer first, the space and its shell with later frames.
    this.later(SHELL_ARRIVES_MS, () => {
      if (this.sidebar) {
        this.sidebar = { ...this.sidebar, spaces: [...this.sidebar.spaces, space] };
        this.sink.sidebar(this.sidebar);
      }
      const shell = shellAgent(terminal, space, this.agents, undefined, Date.now());
      this.agents = [...this.agents, { ...shell, cwd: folder, title: folder.split("/").filter(Boolean).pop() || space.name }];
      this.emitAgents();
      if (!opts?.run) return;
      this.typed.set(terminal, [opts.run]);
      if (startsClaude(opts.run)) this.later(CLAUDE_STARTS_MS, () => this.patch(terminal, { program: "claude-code", since: Date.now() }));
    });
    return { ok: true, space: space.id, terminal };
  }

  // ---------------------------------------------------------------- internals

  private firstTranscript(terminal: string) {
    this.sessions[terminal] = { turns: [] };
    this.patch(terminal, { chat: true });
    this.sendSession(terminal);
  }

  private pageTurns(terminal: string) {
    return CHAT_PAGE_TURNS[terminal] ?? PAGE_TURNS;
  }

  private agent(terminal: string) {
    return this.agents.find((a) => a.terminal === terminal);
  }

  private gate(terminal: string, overDraft = false): Gate {
    const a = this.agent(terminal);
    if (!a) return { ok: false, reason: "No such terminal" };
    if (a.state === "blocked") return { ok: false, reason: "Claude is waiting for an answer to its question" };
    if (a.state === "unknown") return { ok: false, reason: "Can't tell whether the terminal is ready for input" };
    const draft = this.drafts.get(terminal);
    if (draft !== undefined && !overDraft) return { ok: false, reason: DRAFT_REASON, draft: draft.text };
    return { ok: true, working: a.state === "working" };
  }

  private dialogOf(terminal: string): DemoDialog | null {
    const questions = DEMO_QUESTIONS[terminal];
    if (!questions) return null;
    let d = this.dialogs.get(terminal);
    if (!d) this.dialogs.set(terminal, (d = new DemoDialog(questions)));
    return d;
  }

  private meta(terminal: string): SessionMeta {
    const a = this.agent(terminal);
    return {
      title: a?.title ?? terminal,
      state: a?.state ?? "unknown",
      input: this.gate(terminal),
      prompt: a?.state === "blocked" ? (this.dialogOf(terminal)?.prompt() ?? DEMO_PROMPTS[terminal] ?? CHAT_PROMPTS[terminal] ?? null) : null,
      // The billing migration runs helpers: its chat shows Claude's counts above the composer.
      ...(terminal === "t2" && a?.state === "working" ? { background: [{ count: 2, label: "background tasks" }, { count: 3, label: "agents" }] } : {}),
    };
  }

  private sendSession(terminal: string) {
    if (!this.watched.has(terminal)) return;
    const a = this.agent(terminal);
    const s = this.sessions[terminal];
    if (!a || !a.chat || !s) {
      this.sink.unavailable(terminal, a && !a.chat ? `${a.program} has no chat view. Use the screen.` : "No Claude session found for this terminal");
      return;
    }
    this.sink.session(terminal, { sessionId: `demo-${terminal}`, cwd: a.cwd ?? "/", guess: false });
    const start = Math.max(0, s.turns.length - this.pageTurns(terminal));
    this.sink.ops(terminal, { reset: true, ops: s.turns.slice(start).flat(), earlier: start > 0 ? `turn:${start}` : null });
    this.sink.meta(terminal, this.meta(terminal));
  }

  /** Add ops to the session's last turn (or start a new turn), and tell watchers. */
  private append(terminal: string, ops: Op[], newTurn = false) {
    const s = this.sessions[terminal];
    if (!s) return;
    if (newTurn || s.turns.length === 0) s.turns.push([...ops]);
    else s.turns[s.turns.length - 1]!.push(...ops);
    if (this.watched.has(terminal)) this.sink.ops(terminal, { reset: false, ops });
  }

  private setState(terminal: string, state: AgentState, patch: Partial<AgentSummary> = {}) {
    this.patch(terminal, { state, since: Date.now(), ...patch });
  }

  private patch(terminal: string, patch: Partial<AgentSummary>) {
    this.agents = this.agents.map((a) => (a.terminal === terminal ? { ...a, ...patch } : a));
    this.emitAgents();
    if (this.watched.has(terminal)) this.sink.meta(terminal, this.meta(terminal));
  }

  private emitAgents() {
    this.sink.agents(this.agents.map((a) => ({ ...a })));
  }

  /** One step of the live session (t2). */
  private tick() {
    const steps = ledgerTurn(this.liveTurn);
    const stepFn = steps[this.liveStep]!;
    const t = new TurnBuilder(Date.now());
    stepFn(t);
    const isPrompt = t.ops.some((o) => o.op === "block" && o.block.kind === "user");
    this.append("t2", t.ops, isPrompt);
    const tool = t.ops.find((o) => o.op === "block" && o.block.kind === "tool");
    const msg = tool && tool.op === "block" && tool.block.kind === "tool" ? `${tool.block.name} ${String(Object.values(tool.block.input)[0] ?? "").slice(0, 40)}` : "Thinking";
    this.patch("t2", { msg, preview: this.agent("t2")?.preview ?? null });
    if (++this.liveStep >= steps.length) {
      this.liveTurn++;
      this.liveStep = 0;
    }
  }

  private later(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (this.running) fn();
    }, ms);
    this.timers.add(t);
  }

  private delay() {
    return new Promise<void>((res) => setTimeout(res, this.opts.latencyMs ?? LATENCY_MS));
  }
}


/** The text of the last user message in a demo session, as Claude puts it back after an interrupt. */
function lastUserText(turns: readonly Turn[] | undefined): string | undefined {
  for (const turn of [...(turns ?? [])].reverse())
    for (const op of [...turn].reverse()) if (op.op === "block" && op.block.kind === "user") return op.block.text;
  return undefined;
}

/** Whether `connection` is the demo and holds this phone file (see DemoConnection.holdsFile). */
export function demoHoldsFile(connection: Connection | null, uri: string): boolean {
  return connection instanceof DemoConnection && connection.holdsFile(uri);
}
