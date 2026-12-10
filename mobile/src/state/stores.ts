// The live data stores, and the ConnectionSink that fills them. Plain zustand vanilla stores (no
// React Native imports) so the unit tests can use them; components read them through the hooks
// in src/state/hooks.ts.
import { createStore } from "zustand/vanilla";

import { RequestError, type ConnectionSink, type ConnectionStatus } from "@/client/connection";
import type { AgentSummary, Feature, Sidebar } from "@/client/protocol";
import {
  applyOps,
  emptySession,
  prependPage,
  withHistory,
  withInfo,
  withMeta,
  withUnavailable,
  withWatchStart,
  type SessionState,
} from "./session";
import type { OpsPage } from "@/client/protocol";

// ------------------------------------------------------------------ connection

export interface ConnectionStore {
  status: ConnectionStatus;
  /** What the bridge can do, from its last hello. Kept while it reconnects, so controls don't
   *  blink away and back; cleared with the connection (resetLiveData). */
  features: readonly Feature[];
}

export const connectionStore = createStore<ConnectionStore>(() => ({ status: { kind: "idle" }, features: [] }));

// ------------------------------------------------------------------ agents (the inbox)

export interface AgentsStore {
  /** In the bridge's order. Grouping and sorting are the inbox's job. */
  list: readonly AgentSummary[];
  byTerminal: Readonly<Record<string, AgentSummary>>;
  /** False until the first `agents` frame: the inbox shows skeleton rows until then. */
  received: boolean;
}

export const agentsStore = createStore<AgentsStore>(() => ({ list: [], byTerminal: {}, received: false }));

/**
 * Every frame carries the whole list. An agent whose fields did not change keeps its old object, so
 * screens that select one agent (every open chat, every inbox row) skip re-rendering.
 */
export function setAgents(next: readonly AgentSummary[]) {
  const prev = agentsStore.getState().byTerminal;
  const byTerminal: Record<string, AgentSummary> = {};
  const list = next.map((a) => {
    const old = prev[a.terminal];
    const kept = old && sameAgent(old, a) ? old : a;
    byTerminal[a.terminal] = kept;
    return kept;
  });
  agentsStore.setState({ list, byTerminal, received: true });
}

function sameAgent(a: AgentSummary, b: AgentSummary): boolean {
  const ka = Object.keys(a) as (keyof AgentSummary)[];
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

/** The desktop sidebar. Null until the bridge sends one, and when it can't read it (the list then
 *  groups agents by space name alone). */
export const sidebarStore = createStore<{ sidebar: Sidebar | null }>(() => ({ sidebar: null }));

/** Optimistic local change, e.g. unread -> false right after `seen`. The next frame overrides it. */
export function patchAgent(terminal: string, patch: Partial<AgentSummary>) {
  const { list } = agentsStore.getState();
  if (!list.some((a) => a.terminal === terminal)) return;
  setAgents(list.map((a) => (a.terminal === terminal ? { ...a, ...patch } : a)));
}

// ------------------------------------------------------------------ sessions (one per watched terminal)

export interface SessionsStore {
  byTerminal: Readonly<Record<string, SessionState>>;
}

export const sessionsStore = createStore<SessionsStore>(() => ({ byTerminal: {} }));

export function getSession(terminal: string): SessionState {
  return sessionsStore.getState().byTerminal[terminal] ?? emptySession;
}

export function updateSession(terminal: string, fn: (s: SessionState) => SessionState) {
  sessionsStore.setState((st) => ({ byTerminal: { ...st.byTerminal, [terminal]: fn(st.byTerminal[terminal] ?? emptySession) } }));
}

/** Sessions no open screen holds, kept for a quick reopen (least recently let go first). */
export const KEEP_UNHELD_SESSIONS = 4;
const holders = new Map<string, number>();
let unheld: string[] = [];

/**
 * A chat screen holds its terminal's session while it is mounted, watched or not. Once no screen
 * holds it, it is kept among the last few let go and then dropped, so memory doesn't grow with
 * every chat opened. Returns the release.
 */
export function holdSession(terminal: string): () => void {
  holders.set(terminal, (holders.get(terminal) ?? 0) + 1);
  unheld = unheld.filter((t) => t !== terminal);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (holders.get(terminal) ?? 1) - 1;
    if (n > 0) return void holders.set(terminal, n);
    holders.delete(terminal);
    unheld.push(terminal);
    while (unheld.length > KEEP_UNHELD_SESSIONS) dropSession(unheld.shift()!);
  };
}

/** A watch starts or ends: the meta held from before can't be trusted (see metaFresh). */
export function markMetaStale(terminal: string) {
  if (sessionsStore.getState().byTerminal[terminal]) updateSession(terminal, withWatchStart);
}

/** Forget a terminal's session (its chat closed and nothing watches it). */
export function dropSession(terminal: string) {
  sessionsStore.setState((st) => {
    if (!(terminal in st.byTerminal)) return st;
    const { [terminal]: _, ...rest } = st.byTerminal;
    return { byTerminal: rest };
  });
}

/**
 * Load the turns before what the chat holds. No-op while a page is loading or when the session's
 * start is already shown. `fetchPage` is Connection.history bound to the terminal.
 */
export async function loadEarlier(terminal: string, fetchPage: (before: string) => Promise<OpsPage>): Promise<void> {
  const s = getSession(terminal);
  if (s.history.loading || s.earlier === null) return;
  const cursor = s.earlier;
  updateSession(terminal, (cur) => withHistory(cur, { loading: true, error: null, busy: false }));
  try {
    const page = await fetchPage(cursor);
    // Drop the page if the session was reset meanwhile (its cursor no longer matches).
    updateSession(terminal, (cur) => (cur.earlier === cursor ? prependPage(cur, page) : withHistory(cur, { loading: false, error: null, busy: false })));
  } catch (e) {
    // 409: the session changed under the cursor. The connection re-watches and a reset batch
    // replaces what the chat holds, so this is not an error to show.
    const stale = e instanceof RequestError && e.status === 409;
    // 503: the bridge is at its limit of open sessions. Nothing is wrong with this chat; the
    // same request works once another session closes. No re-watch (it would be refused too).
    const busy = e instanceof RequestError && e.status === 503;
    const error = stale || busy ? null : e instanceof Error ? e.message : String(e);
    updateSession(terminal, (cur) => withHistory(cur, { loading: false, error, busy }));
  }
}

// ------------------------------------------------------------------ the sink

/** Clear everything the last connection left (switching machines, unpairing). */
export function resetLiveData() {
  connectionStore.setState({ status: { kind: "idle" }, features: [] });
  agentsStore.setState({ list: [], byTerminal: {}, received: false });
  sidebarStore.setState({ sidebar: null });
  sessionsStore.setState({ byTerminal: {} });
  unheld = [];
}

export const storeSink: ConnectionSink = {
  status: (status) => connectionStore.setState(status.kind === "online" ? { status, features: status.features } : { status }),
  agents: (list) => setAgents(list),
  sidebar: (sidebar) => sidebarStore.setState({ sidebar }),
  session: (terminal, info) => updateSession(terminal, (s) => withInfo(s, info)),
  ops: (terminal, frame) => updateSession(terminal, (s) => applyOps(s, frame)),
  meta: (terminal, meta) => updateSession(terminal, (s) => withMeta(s, meta)),
  unavailable: (terminal, reason) => updateSession(terminal, (s) => withUnavailable(s, reason)),
};
