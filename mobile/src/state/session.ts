// One terminal's session as the chat shows it: the display blocks in transcript order plus the
// tool results keyed by tool id. Pure functions over immutable values; the sessions store
// (src/state/stores.ts) holds one of these per watched terminal.
import type { Block, Op, OpsPage, SessionMeta } from "@/client/protocol";

export interface ToolResult {
  text: string;
  isError: boolean;
}

export interface SessionInfo {
  sessionId: string;
  cwd: string;
  /** The bridge guessed the transcript (no hook mapping): show it, but say so. */
  guess: boolean;
}

export interface SessionState {
  blocks: readonly Block[];
  /** Block id -> position in `blocks`. */
  pos: ReadonlyMap<string, number>;
  /** Tool block id -> its result. A result can arrive before its block is loaded (paging). */
  results: Readonly<Record<string, ToolResult>>;
  /** Cursor for the turns before the first block; null when the first block starts the session. */
  earlier: string | null;
  /** Paging state. `busy`: the bridge refused for now (503, its open-session limit): retrying
   *  later works, so the UI says so quietly instead of showing an error. */
  history: { loading: boolean; error: string | null; busy: boolean };
  meta: SessionMeta | null;
  /** A `meta` arrived since the current watch began. Until then `meta` is from an earlier watch
   *  and may show a dialog that was answered meanwhile: its prompt must not be offered. */
  metaFresh: boolean;
  info: SessionInfo | null;
  /** Why this terminal has no chat to show (from an `unavailable` frame), else null. */
  unavailable: string | null;
  /** True once the first `ops` frame arrived. Until then the chat shows a skeleton. */
  loaded: boolean;
  /** Bumped on every change; handy as a list's extraData. */
  version: number;
}

export const emptySession: SessionState = {
  blocks: [],
  pos: new Map(),
  results: {},
  earlier: null,
  history: { loading: false, error: null, busy: false },
  meta: null,
  metaFresh: false,
  info: null,
  unavailable: null,
  loaded: false,
  version: 0,
};

/**
 * Apply an `ops` frame. `reset` replaces the blocks, and then `earlier` is the new cursor.
 * Watching again (a chat shown after its watch was let go, a reconnect) sends a reset with the
 * latest turns. When those overlap what the chat holds, the older blocks it already loaded stay
 * and only the overlap onwards is replaced, so the feed neither flashes nor loses its place.
 */
export function applyOps(s: SessionState, frame: { reset: boolean; ops: readonly Op[]; earlier?: string | null }): SessionState {
  const base = frame.reset ? resetBase(s, frame.ops, frame.earlier ?? null) : s;
  const blocks = [...base.blocks];
  const pos = new Map(base.pos);
  let results: Record<string, ToolResult> | null = null;
  for (const op of frame.ops) {
    if (op.op === "block") {
      const at = pos.get(op.block.id);
      if (at === undefined) {
        pos.set(op.block.id, blocks.length);
        blocks.push(op.block);
      } else blocks[at] = op.block;
    } else {
      results ??= { ...base.results };
      results[op.id] = { text: op.text, isError: op.isError };
    }
  }
  return {
    ...base,
    blocks,
    pos,
    results: results ?? base.results,
    // A frame without `earlier` keeps the cursor; only a reset (or paging) moves it.
    earlier: base.earlier,
    unavailable: null,
    loaded: true,
    version: s.version + 1,
  };
}

function resetBase(s: SessionState, ops: readonly Op[], earlier: string | null): SessionState {
  const first = ops.find((op) => op.op === "block");
  const at = first?.op === "block" ? s.pos.get(first.block.id) : undefined;
  if (at === undefined) return { ...s, blocks: [], pos: new Map(), results: {}, earlier };
  const blocks = s.blocks.slice(0, at);
  const pos = new Map<string, number>();
  blocks.forEach((b, i) => pos.set(b.id, i));
  // The held cursor reaches further back. It stays valid while the bridge's session generation
  // (the part before the dot) is the same; the session's start (null) is its start either way.
  const keep = s.earlier === null || (earlier !== null && s.earlier.split(".")[0] === earlier.split(".")[0]);
  return { ...s, blocks, pos, earlier: keep ? s.earlier : earlier };
}

/** Put an older page of history in front. Blocks already held win over the page's copies. */
export function prependPage(s: SessionState, page: OpsPage): SessionState {
  const older: Block[] = [];
  const seen = new Set<string>();
  const results: Record<string, ToolResult> = {};
  for (const op of page.ops) {
    if (op.op === "block") {
      if (s.pos.has(op.block.id) || seen.has(op.block.id)) continue;
      seen.add(op.block.id);
      older.push(op.block);
    } else results[op.id] = { text: op.text, isError: op.isError };
  }
  const blocks = [...older, ...s.blocks];
  const pos = new Map<string, number>();
  blocks.forEach((b, i) => pos.set(b.id, i));
  return {
    ...s,
    blocks,
    pos,
    results: { ...results, ...s.results },
    earlier: page.earlier,
    history: { loading: false, error: null, busy: false },
    version: s.version + 1,
  };
}

export function withMeta(s: SessionState, meta: SessionMeta): SessionState {
  return { ...s, meta, metaFresh: true, version: s.version + 1 };
}

/** A watch (re)starts: the meta held so far is from before it. */
export function withWatchStart(s: SessionState): SessionState {
  return s.metaFresh ? { ...s, metaFresh: false, version: s.version + 1 } : s;
}

/** The `session` frame. The same session again (watching again) keeps what the chat holds; a
 *  new or replaced one (/clear, resume) starts over, keeping the meta until the next one. */
export function withInfo(s: SessionState, info: SessionInfo): SessionState {
  if (s.loaded && s.info?.sessionId === info.sessionId) return { ...s, info, version: s.version + 1 };
  return { ...emptySession, meta: s.meta, metaFresh: s.metaFresh, info, version: s.version + 1 };
}

export function withUnavailable(s: SessionState, reason: string): SessionState {
  return { ...s, unavailable: reason, loaded: true, version: s.version + 1 };
}

export function withHistory(s: SessionState, history: SessionState["history"]): SessionState {
  return { ...s, history, version: s.version + 1 };
}
