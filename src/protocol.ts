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

import type { Block, Op } from "./parse.ts";

export type { Block, Op, Tone } from "./parse.ts";

export type ProtocolVersion = 1;

/**
 * What this bridge can do beyond protocol 1, in `hello` and `Health`. An app shows a feature's
 * controls only when its name is listed; an older bridge sends no `features` at all (treat as []).
 * "pictures": attach, attachments, SendBody.attachments, UserBlock.attachments. From 0.5.8 a
 * `text` Block may carry `pictures` too (an agent's own: made, read or named), loaded the same way.
 * "terminals": POST /m/terminals and "shell" rows in `agents`.
 * "app": GET /m/app and /m/app/apk (a build may still be absent: 404).
 * "spaces": GET /m/folders and POST /m/spaces.
 * "manage": POST /m/spaces/:id and POST /m/t/:id/tab (close, rename).
 */
export type Feature = "pictures" | "terminals" | "app" | "spaces" | "manage";

// ------------------------------------------------------------------ agents (the inbox)

export type AgentState = "idle" | "working" | "done" | "blocked" | "error" | "unknown";

/** Why a blocked agent waits, when herdr-core knows. */
export type BlockKind = "permission" | "question" | "auth" | null;

/** One live terminal that runs a coding agent, as the inbox shows it. Also a terminal started from
 *  the phone (POST /m/terminals) while it lives, even before an agent runs in it: then `program` is
 *  "shell", `chat` false, `state` "idle", and it takes `send` and `keys` like any terminal. Once
 *  Claude Code starts in it, it is a normal agent row. */
export interface AgentSummary {
  /** herdr-core address on the bridge's machine, such as "t7". The id in every other call. */
  terminal: string;
  /** herdr-core's program key: "claude-code", "codex", …; "shell" for a phone-started terminal
   *  that runs no agent (yet). A shell's `title`: its name, else its desktop tab's name unless
   *  that is only the tab's number, else its folder's name. */
  program: string;
  /** True when the chat view works for it: Claude Code, (from 0.5.3) Codex and (from 0.5.4)
   *  Antigravity. From 0.5.8 also before the agent has a conversation (a new agent starts one
   *  with its first message): the chat is then empty. Else: screen view only. */
  chat: boolean;
  /** Best name for a row: session title, else tab name, else the folder name. Never empty. */
  title: string;
  space: string | null;
  /** Herdr's id of that space (the terminal's `herdr.space` label): the key into `Sidebar.spaces`.
   *  Null when the terminal is in no space of the app. */
  spaceId: string | null;
  tab: string | null;
  /** From 0.5.5: Herdr's id of that tab (the terminal's `herdr.tab` label), as the desktop's
   *  "Copy reference" names it. Null when the terminal is in no tab of the app. */
  tabId?: string | null;
  cwd: string | null;
  state: AgentState;
  kind: BlockKind;
  /** herdr-core's one-line status message, when it has one. */
  msg: string | null;
  /** When `state` last changed, ms since the epoch. 0 when unknown. */
  since: number;
  /** The terminal that started this one (a helper agent), or null. */
  parent: string | null;
  /** When herdr-core created this terminal, ms since the epoch (0.4.0; absent from older bridges,
   *  0 when unknown). Fixed for the terminal's life; herdr-core numbers terminals afresh when it
   *  restarts, so a reused `terminal` id with another `started` is another terminal. */
  started?: number;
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
 * When the message may already be in the terminal, so putting it back into the app's draft would
 * invite a second paste (0.4.0):
 * `unsent` (sends with pictures): it waits, untouched, in Claude's input box; the Enter key
 *   (POST /m/t/:id/keys) sends it.
 * `unconfirmed`: whether it was sent is unknown; show the reason as is. On a send with pictures
 *   when the box changed in the terminal or nothing showed Claude taking it, and on any send whose
 *   typing timed out ("Timed out typing into the terminal; the message may be there already…").
 * Any other refusal means nothing was typed: the message can go back into the draft.
 */
export type Gate = { ok: true; working: boolean } | { ok: false; reason: string; draft?: string; unsent?: true; unconfirmed?: true };

/**
 * A blocked agent's dialog, read off the terminal screen, as buttons. Claude Code's dialogs, and
 * (from 0.5.7) Antigravity's permission request and folder trust question; never Codex's.
 *
 * From 0.5.0 also (the fields below marked so; an older bridge never sends them):
 * - a dialog with several questions, one step at a time: `steps` names them all, the dialog shown
 *   is the step on screen (which one, the screen doesn't say), an answer brings the next `meta`
 *   with the next step, and the last step (title "Review your answers", the answers in `detail`)
 *   sends or cancels them. `POST …/answer { move }` goes a step back or on.
 * - multiple choice: options carry `checked`, an answer toggles one, and `confirm` names the row
 *   that goes on (`{ move: "next" }` presses it).
 * - free text: an `input` option takes `{ option, text }` instead of a press.
 */
export interface Prompt {
  kind: BlockKind;
  /** The question or the permission request, plain text. */
  title: string;
  /** What it is about (the command, the file, the plan), plain text, may be long. "" when none. */
  detail: string;
  options: PromptOption[];
  /** 0.5.0. The steps of a dialog with several questions, in order, the review last. */
  steps?: PromptStep[];
  /** 0.5.0. Multiple choice: the label of the row that ends this list. */
  confirm?: "Next" | "Submit";
}

export interface PromptStep {
  label: string;
  /** Answered already. */
  done: boolean;
}

export interface PromptOption {
  /** Opaque; send it back in `POST /m/t/:id/answer`. It names this exact dialog: after any
   *  answer, toggle or step the next `meta` carries new ids. */
  id: string;
  label: string;
  /** The explanation under the label in a question menu, plain text. Absent when there is none. */
  description?: string;
  /** The option the cursor is on. */
  selected: boolean;
  /** 0.5.0. Multiple choice: whether it is ticked. Absent in a single-choice list. */
  checked?: boolean;
  /** 0.5.0. Takes typed text: answer with `{ option, text }`. `label` is its placeholder
   *  ("Type something else"). */
  input?: true;
  /** 0.5.0. The text typed into an `input` option so far (multiple choice keeps it on screen).
   *  A new text replaces it; an empty one takes it back. */
  value?: string;
}

/** `POST /m/t/:id/answer`. `option`: a PromptOption.id from the latest `meta`. 0.5.0: `text` and
 *  `move`; before, only `option`. */
export type AnswerBody = { option: string; text?: string } | { move: "back" | "next" };

/** One count from Claude Code's own mode line, in its words: `{ count: 6, label: "background tasks" }`.
 *  Codex: its "1 background terminal running" as `{ count: 1, label: "background terminal" }`. */
export interface Background {
  count: number;
  label: string;
}

export interface SessionMeta {
  title: string;
  state: AgentState;
  input: Gate;
  /** From 0.5.2: what Claude Code says runs behind the chat (shells, background tasks, agents),
   *  as its screen's mode line counts them. Absent when it names nothing or the line can't be read. */
  background?: Background[];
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
  | { type: "hello"; protocol: ProtocolVersion; machine: string; server: string; features?: Feature[] }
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
//      Any other live terminal (Codex, other agents, a shell): herdr's own guards only. The text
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
//
// Pictures (0.4.0). Upload each one, then name them in a send:
// POST /m/t/:id/attach     raw image bytes     -> Attachment  (Claude Code terminals only)
//      The body is the file itself, at most 10 MiB (10485760 bytes). Its type and size are read from
//      its header, never from Content-Type: a PNG, JPEG, WebP or GIF that parses to its end and
//      then decodes (macOS's own decoder; a PNG is also checked to its last byte), else 415.
//      Lossless and arithmetic-coded JPEGs are 415 too. At most 8000 pixels on a side (Claude's
//      limit), else 422. An upload can take a few seconds while the picture is decoded. 413 too big, 409 not a Claude
//      Code terminal, 507 the picture can't fit in the computer's store even after its oldest
//      pictures are deleted. The picture is kept on the computer (in the bridge's state folder,
//      never in a project) for 7 days, or less when the store (500 MB) needs room for newer ones.
//      Every refusal's `reason` is written to be shown as is.
// GET  /m/attachments/:aid                     -> the picture's bytes, with its image Content-Type
//      For thumbnails, with the same Authorization header. 404 when unknown or expired.
// SendBody.attachments: up to 4 ids. Text may then be empty. Claude Code gets each picture as an
//      attached image ("[Image #1]" in its box), exactly as if it was pasted at the desktop: no
//      permission prompt, nothing written into the project. 404 when an id is unknown or expired
//      (upload again), 409 when the terminal isn't Claude Code. Claude Code can lose the Enter
//      while it shrinks a big picture. The bridge then presses Enter again, only while the input
//      box holds exactly what it pasted and Claude is idle or done; a send with pictures can take
//      some seconds longer, and two to one terminal go one after the other. Two more 409s, both
//      meaning "don't send it again", since the message may already be there (Gate.unsent and
//      Gate.unconfirmed; any other refusal means nothing was pasted):
//      "The message is in Claude's input box in the terminal but wasn't sent; press Enter to send
//      it" (still there, untouched: offer the Enter key), and "Couldn't confirm the message was
//      sent: Claude's input box changed in the terminal; check it there" (someone typed into or
//      cleared the box, or nothing showed Claude taking the message).
//      In the chat, the user block of that turn carries `attachments` (see UserBlock below).
//
// New terminals (0.4.0):
// POST /m/terminals        NewTerminalBody     -> NewTerminal
//      A plain shell in a new tab of that space on the desktop (the space's folder as its working
//      directory), started without switching what the desktop shows. It outlives the bridge. It
//      is in the next `agents` frame as a "shell" row (see AgentSummary) until it ends. With
//      `run`: that line is typed into the shell once it is ready (the response doesn't wait).
//      400 bad body, 404 no such open space, 409 `name` taken, 403 refused by the write
//      allowlist, 429 already 10 live terminals started from the phone (close some at the
//      computer), 502 herdr couldn't start it. Every `reason` can be shown as is.
//
// New spaces (0.4.1, feature "spaces"):
// GET  /m/folders?path=<absolute path>         -> Folders
//      That folder's subfolders on the computer, for picking where a new space goes. Without
//      `path`: the owner's home folder. 400 not an absolute path, 404 no such folder, 403 the
//      computer doesn't let it be read.
// POST /m/spaces           NewSpaceBody        -> NewSpace
//      A new space on the desktop in that folder, with one plain shell in its first tab, made
//      without switching what the desktop shows. The space is in the next `sidebar` frame and the
//      shell in the next `agents` frame, as with POST /m/terminals (and it counts toward the
//      same 10). With `run`: typed into the shell once it is ready.
//      400 bad body, 404 no such folder, 403 refused by the write allowlist, 429 already 10 live
//      terminals started from the phone, 502 Herdr couldn't make it.
//
// The app's own update (0.4.0, Android):
// GET  /m/app                                  -> AppBuild, or 404 `{ ok: false, reason }` when
//      the computer has no build to offer (none built, or the file doesn't match its sidecar).
// GET  /m/app/apk                              -> the APK, application/vnd.android.package-archive,
//      with Content-Length. Check its sha256 against AppBuild before installing. 404 as above.
//
// Errors: a JSON `{ ok: false, reason }` body with a 4xx/5xx status. A JSON request body over
// 256 KiB is refused with 413 "request too big".

export interface Health {
  ok: true;
  protocol: ProtocolVersion;
  machine: string;
  server: string;
  /** Absent on bridges before 0.4.0. */
  features?: Feature[];
}

/** The terminal's visible screen as plain text, for agents without a chat view and for dialogs
 *  that could not be read as a Prompt. */
export interface Screen {
  text: string;
  cols: number;
  rows: number;
}

export interface SendBody {
  /** May be "" (or only spaces) when `attachments` has at least one id. */
  text: string;
  /** Send even though Claude's input box shows text (Gate.draft). Every other check stays. */
  overDraft?: boolean;
  /** Attachment ids from POST /m/t/:id/attach, at most 4, in the order to show them. */
  attachments?: string[];
}

/** The answer to POST /m/t/:id/attach. `type` is the sniffed one: "image/png", "image/jpeg",
 *  "image/webp" or "image/gif". `id` is random (32 hex characters), not derived from anything. */
export interface Attachment {
  id: string;
  bytes: number;
  type: string;
}

/** A user message in the chat: the `user` Block. `images` counts every picture in the turn.
 *  `attachments` (0.4.0): the ids of the ones sent from the phone, in order; load them from
 *  GET /m/attachments/:aid. The other `images - attachments.length` were pasted at the desktop:
 *  there is nothing to load, show a plain "image" placeholder. The "[Image #N]" markers Claude
 *  Code puts in the text are removed. A block can arrive again with the same id once its
 *  pictures are known: replace it in place. */
export type UserBlock = Extract<Block, { kind: "user" }>;

export interface NewTerminalBody {
  /** A space id from the `sidebar` frame (SpaceSummary.id): open, not hibernated. */
  space: string;
  /** One line typed into the shell once it is ready, at most 1000 characters, no line breaks. */
  run?: string;
  /** herdr name for the terminal: 1-32 of a-z 0-9 - _, starting with a letter or digit, not
   *  shaped like an address (t7), unique among live terminals. The desktop
   *  tab gets it as its name too (best effort). Without it the desktop numbers the tab. */
  name?: string;
}

/** The terminal started by POST /m/terminals: its address, the id for every other call. */
export interface NewTerminal {
  terminal: string;
}

/** One folder on the computer and the folders in it (GET /m/folders). */
export interface Folders {
  /** The folder listed: absolute, normalized. */
  path: string;
  /** The folder it is in; null at the top. */
  parent: string | null;
  /** The owner's home folder, so paths under it can be shown as "~/…". */
  home: string;
  /** The names of the folders in it, by name; hidden ones (".git") are left out. At most 500. */
  folders: string[];
  /** There are more than 500: the rest is left out. */
  more?: boolean;
  /** Folders worth starting from: the ones that hold the open spaces' folders, those holding the
   *  most spaces first. At most 8, absolute, never the home folder. */
  places: string[];
}

export interface NewSpaceBody {
  /** An existing folder on the computer, absolute: the space's terminals start in it. */
  folder: string;
  /** The space's name, one line of at most 60 characters. Without it the desktop calls the space
   *  after its folder. */
  name?: string;
  /** As NewTerminalBody.run. */
  run?: string;
}

/** The space made by POST /m/spaces: its id (SpaceSummary.id) and its shell's address. */
export interface NewSpace {
  space: string;
  terminal: string;
}

/** The Android build the computer offers (GET /m/app). It is the release build's sidecar
 *  (mobile/dist/herdr-chat.json, the same shape), offered only while the APK's size and hashes
 *  match it. Install it when `versionCode` is higher than the installed one. */
export interface AppBuild {
  version: string;
  versionCode: number;
  bytes: number;
  /** Lowercase hex. */
  sha256: string;
  md5: string;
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

// Closing and renaming (0.5.0, feature "manage"):
//   POST /m/spaces/:id   ManageBody → Action. The open space with that id.
//   POST /m/t/:id/tab    ManageBody → Action. The desktop tab that holds terminal :id (any live
//                        terminal, also a plain shell).
//   Closing ends every terminal inside, at once and without a question on the desktop: the app
//   asks the person first. Renaming to "" gives the automatic name back (a space: its folder's;
//   a tab: its number). 404: not open any more. 502: the Herdr app refused or isn't answering.
export type ManageBody = { op: "close" } | { op: "rename"; name: string };
