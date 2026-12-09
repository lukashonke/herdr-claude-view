// The contract between the bridge (this server's /m/ API) and the mobile app (mobile/).
// TYPES ONLY: the mobile app imports this file with `import type`, so nothing here may exist at
// run time (no consts, no enums, no functions). Change it in one commit with both sides.
//
// Transport
//   HTTP   every /m/ request carries `Authorization: Bearer <pairing token>`.
//   WS     GET /m/ws, then the first client frame must be `auth` within 5 s. Client frames are
//          at most 64 KiB. A refused socket gets a `denied` frame, then closes with a code:
//          4001 refused (wrong token, not paired, bad first frame): don't retry until re-paired;
//          4002 no auth frame in time: retry (a slow connection);
//          4003 too many connections on the bridge: retry later, with backoff.
//   Host   must be an address the bridge listens on, with its port (`100.76.1.2:7841`,
//          `127.0.0.1:7841`, `localhost:7841`): a DNS-rebinding page's Host is a domain name.
//          The Android emulator reaches a dev bridge through `adb reverse tcp:<port> tcp:<port>`
//          at 127.0.0.1, never 10.0.2.2.
//   Origin HTTP: none at all (browsers send one; the app's fetch doesn't). WS upgrade: none, or
//          exactly `http://<Host>`, which React Native's WebSocket always sends. Anything else: 403.
//   Frames are JSON text, one message per frame.

import type { Op } from "./parse.ts";

export type { Block, Op, Tone } from "./parse.ts";

export type ProtocolVersion = 1;

// ------------------------------------------------------------------ agents (the inbox)

export type AgentState = "idle" | "working" | "done" | "blocked" | "error" | "unknown";

/** Why a blocked agent waits, when herdr-core knows. */
export type BlockKind = "permission" | "question" | "auth" | null;

/** One live terminal that runs a coding agent, as the inbox shows it. */
export interface AgentSummary {
  /** herdr-core address on the bridge's machine, such as "t7". The id in every other call. */
  terminal: string;
  /** herdr-core's program key: "claude-code", "codex", … */
  program: string;
  /** True when the chat view works for it (Claude Code with a transcript). Else: screen view only. */
  chat: boolean;
  /** Best name for a row: session title, else tab name, else the folder name. Never empty. */
  title: string;
  space: string | null;
  /** Herdr's id of that space (the terminal's `herdr.space` label): the key into `Sidebar.spaces`.
   *  Null when the terminal is in no space of the app. */
  spaceId: string | null;
  tab: string | null;
  cwd: string | null;
  state: AgentState;
  kind: BlockKind;
  /** herdr-core's one-line status message, when it has one. */
  msg: string | null;
  /** When `state` last changed, ms since the epoch. 0 when unknown. */
  since: number;
  /** The terminal that started this one (a helper agent), or null. */
  parent: string | null;
  /** Finished or blocked since the person last looked (herdr's own "seen" label, shared with the desktop). */
  unread: boolean;
  pinned: boolean;
  /** The start of the agent's last reply, plain text, at most 160 characters. Null when unknown. */
  preview: string | null;
}

// ------------------------------------------------------------------ the desktop sidebar

/** The desktop sidebar shows one of two workspaces at a time; every space is in exactly one. */
export type Workspace = "default" | "personal";

/** A space of the Herdr app on the bridge's machine, as the desktop sidebar arranges it. */
export interface SpaceSummary {
  /** Herdr's space id; `AgentSummary.spaceId` points here. */
  id: string;
  name: string;
  workspace: Workspace;
  /** Its avatar color, always "#rrggbb" (the bridge resolves the desktop's color names). */
  color: string;
  /** -2 lowered for good (grey avatar), -1 low for today, 0 normal, 1 high for today. Expired ones are 0. */
  priority: -2 | -1 | 0 | 1;
  /** The repo its first terminal is in. Null when it is no repo or git could not answer.
   *  `repo`: the repo's name, only where the desktop shows it next to the space's name (not for a
   *  worktree under its checkout, not when the space is named like the repo); else null. */
  git: { branch: string; ahead: number; behind: number; repo: string | null } | null;
  /** A git worktree's space shown under its checkout: the id of the open space, in the same
   *  workspace, that holds the repo's main checkout. Null for every other space. */
  worktreeOf: string | null;
}

/** A space put away on the desktop: no terminals run, it can be woken there. Read-only here. */
export interface HibernatedSpace {
  id: string;
  name: string;
  workspace: Workspace;
  color: string;
  /** Why it was put away, "" when no reason was given. */
  reason: string;
  /** When, ms since the epoch. */
  at: number;
}

export interface Sidebar {
  /** Every open space (also spaces without agents), in the order the desktop shows them: its own
   *  order, except that each worktree space comes right after its checkout's space (after that
   *  checkout's other worktrees, in their own order). Filter by workspace and the order holds. */
  spaces: SpaceSummary[];
  /** Newest first. */
  hibernated: HibernatedSpace[];
  /** The workspace the desktop shows now. */
  current: Workspace;
  /** False when the desktop has no Personal workspace in use (stock Herdr): the app hides the switch. */
  workspaces: boolean;
}

// ------------------------------------------------------------------ a session (the chat)

/**
 * Whether a message can be typed into the terminal now. Same rules as the desktop view.
 * `draft`: set (the input box's text, trimmed, at most 500 characters) only when text in Claude's
 * input box is the ONLY obstacle. herdr can't tell Claude's grey prompt suggestion from typed
 * text, so it may be either. When it is set, the app may send anyway (SendBody.overDraft) or
 * clear it (POST /m/t/:id/clear-draft).
 */
export type Gate = { ok: true; working: boolean } | { ok: false; reason: string; draft?: string };

/** A blocked agent's dialog, read off the terminal screen, as buttons. */
export interface Prompt {
  kind: BlockKind;
  /** The question or the permission request, plain text. */
  title: string;
  /** What it is about (the command, the file, the plan), plain text, may be long. "" when none. */
  detail: string;
  options: PromptOption[];
}

export interface PromptOption {
  /** Opaque; send it back in `POST /m/t/:id/answer`. */
  id: string;
  label: string;
  /** The explanation under the label in a question menu, plain text. Absent when there is none. */
  description?: string;
  /** The option the cursor is on. */
  selected: boolean;
}

export interface SessionMeta {
  title: string;
  state: AgentState;
  input: Gate;
  /** Set only while the agent is blocked AND its dialog could be read for sure. When the agent is
   *  blocked and this is null, the app shows the raw screen with a key bar instead. */
  prompt: Prompt | null;
}

/** A page of display ops. Ops are in transcript order; a `result` op follows its tool block. */
export interface OpsPage {
  ops: Op[];
  /** Pass as `before` to get the turns before this page; null when this page starts the session. */
  earlier: string | null;
}

// ------------------------------------------------------------------ WebSocket frames

export type ClientFrame =
  | { type: "auth"; token: string; client: { name: string; version: string } }
  /** Start the live feed of one terminal's session. `turns`: how many of the latest turns to send first (default 20). */
  | { type: "watch"; terminal: string; turns?: number }
  | { type: "unwatch"; terminal: string }
  | { type: "ping" };

export type ServerFrame =
  | { type: "hello"; protocol: ProtocolVersion; machine: string; server: string }
  /** Sent instead of `hello`; the socket closes after it. */
  | { type: "denied"; reason: string }
  /** The whole inbox. Sent after `hello` and again whenever anything in it changes. */
  | { type: "agents"; agents: AgentSummary[] }
  /** The desktop sidebar's arrangement. Sent after the first `agents` and again whenever it
   *  changes. `null`: the Herdr app's state can't be read on the bridge's machine (the app then
   *  groups by the `space` names it has). An app that doesn't know this frame ignores it. */
  | { type: "sidebar"; sidebar: Sidebar | null }
  /** A watched terminal's session was found or changed (/clear, resume). The app drops what it has. */
  | { type: "session"; terminal: string; sessionId: string; cwd: string; guess: boolean }
  /** Blocks to add at the end. `reset`: drop what the app has for this terminal first; then
   *  `earlier` is the history cursor (see OpsPage). */
  | { type: "ops"; terminal: string; reset: boolean; ops: Op[]; earlier?: string | null }
  | { type: "meta"; terminal: string; meta: SessionMeta }
  /** A watched terminal has no Claude session that can be shown, and why. */
  | { type: "unavailable"; terminal: string; reason: string }
  | { type: "pong" };

// ------------------------------------------------------------------ HTTP
// GET  /m/health                              -> Health
// GET  /m/t/:id/history?before=<c>&turns=<n>  -> OpsPage
// GET  /m/t/:id/screen                        -> Screen       (any live terminal; keys too)
// POST /m/t/:id/send       SendBody           -> Gate        (409 when not ok)
//      Claude Code: refused while it shows a dialog or its input box holds text (the screen is read).
//      With `overDraft: true`, text in the box doesn't refuse it: a grey suggestion is replaced by
//      the message; typed text is kept and the message is appended right after it, with no space
//      or newline between, and both are submitted together.
//      Any other live terminal (codex, other agents, a shell): herdr's own guards only. The text
//      waits for the person's unsent draft there (up to 60 s), and a program that reports itself
//      blocked is refused. `working` comes from herdr's status, false when the program reports none.
// POST /m/t/:id/interrupt                     -> ActionResult
// POST /m/t/:id/answer     AnswerBody         -> ActionResult
// POST /m/t/:id/keys       KeysBody           -> ActionResult
// POST /m/t/:id/seen                          -> ActionResult
// POST /m/t/:id/clear-draft                   -> ActionResult  (Claude Code only; 409 when refused)
//      Empties Claude's input box. Only when the gate reports a `draft` and Claude isn't working
//      (Esc would interrupt it). Grey suggestion only: nothing to clear, ok. Typed text: cleared
//      and checked on the screen; a menu that opened instead is closed again and reported.
// Errors: a JSON `{ ok: false, reason }` body with a 4xx/5xx status.

export interface Health {
  ok: true;
  protocol: ProtocolVersion;
  machine: string;
  server: string;
}

/** The terminal's visible screen as plain text, for agents without a chat view and for dialogs
 *  that could not be read as a Prompt. */
export interface Screen {
  text: string;
  cols: number;
  rows: number;
}

export interface SendBody {
  text: string;
  /** Send even though Claude's input box shows text (Gate.draft). Every other check stays. */
  overDraft?: boolean;
}

export interface AnswerBody {
  /** A PromptOption.id from the latest `meta`. */
  option: string;
}

/** Named keys herdr-core understands. The bridge accepts only this list. */
export type KeyName = "enter" | "esc" | "tab" | "shift+tab" | "up" | "down" | "left" | "right" | "space" | "backspace" | "ctrl+c" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "y" | "n";

export interface KeysBody {
  keys: KeyName[];
}

export type ActionResult = { ok: true } | { ok: false; reason: string };

// ------------------------------------------------------------------ pairing
// `herdr-claude-view pair` prints a QR code and this link:
//   herdrchat://pair?url=<percent-encoded base url, e.g. http://100.76.1.2:7841>&token=<token>&name=<machine>
