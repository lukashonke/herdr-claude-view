// The one interface the screens talk to. Two implementations: BridgeConnection (the real bridge,
// HTTP + WebSocket) and DemoConnection (bundled invented data). A connection pushes everything it
// hears into a ConnectionSink (the stores implement it), and answers commands with promises.
import type {
  ActionResult,
  AgentSummary,
  Feature,
  Folders,
  Gate,
  KeyName,
  Op,
  OpsPage,
  Screen,
  SessionMeta,
  Sidebar,
  AnswerBody,
  ManageBody,
} from "./protocol";

export type ConnectionStatus =
  /** Not started, or stopped. */
  | { kind: "idle" }
  /** Opening the socket or waiting for `hello`. `attempt` 0 is the first try. */
  | { kind: "connecting"; attempt: number }
  /** `features`: what this bridge can do beyond protocol 1 (empty for a bridge before 0.4.0). */
  | { kind: "online"; machine: string; server: string; features: readonly Feature[]; since: number }
  /** Lost or never reached; the next try is at `retryAt` (ms since epoch). */
  | { kind: "offline"; reason: string; attempt: number; retryAt: number }
  /** The bridge refused the token. No retries until the machine is paired again. */
  | { kind: "denied"; reason: string };

/** Where a connection reports what it hears. Implemented by the stores (src/state/sink.ts). */
export interface ConnectionSink {
  status(status: ConnectionStatus): void;
  agents(agents: AgentSummary[]): void;
  /** The desktop sidebar's spaces and workspaces; null when the bridge can't read them. */
  sidebar(sidebar: Sidebar | null): void;
  /** A watched terminal's session was found or replaced: drop what is held for it. */
  session(terminal: string, info: { sessionId: string; cwd: string; guess: boolean }): void;
  ops(terminal: string, frame: { reset: boolean; ops: Op[]; earlier?: string | null }): void;
  meta(terminal: string, meta: SessionMeta): void;
  unavailable(terminal: string, reason: string): void;
}

/** A picture file on the phone, ready to upload. */
export interface PictureFile {
  uri: string;
  /** image/png, image/jpeg, image/webp or image/gif */
  type: string;
  bytes: number;
}

/** A picture the bridge holds for a later send. */
export interface AttachedPicture {
  id: string;
  bytes: number;
  type: string;
}

export type AttachResult = { ok: true; picture: AttachedPicture } | { ok: false; reason: string };

/** Where an attached picture can be loaded from (an image component's source). */
export interface PictureSource {
  uri: string;
  headers?: Record<string, string>;
}

/** The answer to newTerminal: the new terminal's id, or why it wasn't started. */
export type NewTerminalResult = { ok: true; terminal: string } | { ok: false; reason: string };

/** The answer to folders: one folder's listing, or why it can't be shown. */
export type FoldersResult = { ok: true; folders: Folders } | { ok: false; reason: string };

/** The answer to newSpace: the new space's id and its shell's terminal id, or why it wasn't made. */
export type NewSpaceResult = { ok: true; space: string; terminal: string } | { ok: false; reason: string };

export interface Connection {
  readonly kind: "bridge" | "demo";
  /** Open the connection and keep it open (reconnecting) until stop(). */
  start(): void;
  stop(): void;
  /** Try again now instead of waiting for the backoff timer (app foreground, pull to refresh). */
  reconnectNow(): void;
  /**
   * Follow one terminal's session. Reference-counted: every call returns its own release
   * function; the bridge is told to stop only when the last watcher releases. Survives reconnects.
   */
  watch(terminal: string, turns?: number): () => void;

  history(terminal: string, before: string, turns?: number): Promise<OpsPage>;
  screen(terminal: string): Promise<Screen>;
  /** Resolves with the gate; a closed gate (409) resolves too, with `ok: false`. `overDraft`:
   *  send although Claude's input box shows text (`Gate.draft`); see SendBody. */
  send(terminal: string, text: string, opts?: { overDraft?: boolean; attachments?: string[] }): Promise<Gate>;
  /** Upload one picture for a later send's `attachments`. A refusal (too big, wrong type)
   *  resolves with `ok: false`; `onProgress` gets 0..1 as the bytes go out. */
  attach(terminal: string, file: PictureFile, onProgress?: (fraction: number) => void): Promise<AttachResult>;
  /** Where to load an attached picture from; null when it can't be shown. */
  pictureSource(id: string): PictureSource | null;
  /** Empty Claude's input box (only when the gate reports a `draft` and Claude isn't working). */
  clearDraft(terminal: string): Promise<ActionResult>;
  interrupt(terminal: string): Promise<ActionResult>;
  /** Answer the dialog a blocked agent shows: an option (with the text for a free-text one), or
   *  a move between the steps of a dialog with several questions. */
  answer(terminal: string, answer: AnswerBody): Promise<ActionResult>;
  /** Close or rename an open space on the computer. Closing ends its terminals. */
  manageSpace(space: string, body: ManageBody): Promise<ActionResult>;
  /** Close or rename the desktop tab that holds this terminal. Closing ends its terminals. */
  manageTab(terminal: string, body: ManageBody): Promise<ActionResult>;
  keys(terminal: string, keys: KeyName[]): Promise<ActionResult>;
  seen(terminal: string): Promise<ActionResult>;
  /** Start a plain shell in a new desktop tab of an open space (`run` is typed into it once it is
   *  ready). It shows up in the agents list on its own, a moment later. Refusals and network
   *  failures resolve with `ok: false` and a reason to show. */
  newTerminal(space: string, opts?: { run?: string; name?: string }): Promise<NewTerminalResult>;
  /** The folders in a folder on the computer (its home folder without `path`), for picking where
   *  a new space goes. A refusal or a network failure resolves with `ok: false`. */
  folders(path?: string): Promise<FoldersResult>;
  /** Make a space in a folder on the computer, with a plain shell in it (`run` is typed into it
   *  once it is ready). The space and its shell show up on their own, a moment later, as with
   *  newTerminal. */
  newSpace(folder: string, opts?: { name?: string; run?: string }): Promise<NewSpaceResult>;
}

/** A failed HTTP call: network down, bad status, or a body that is not what was expected. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "RequestError";
  }
}
