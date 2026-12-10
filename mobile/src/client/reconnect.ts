// The connection's life cycle as a pure state machine: events in, next state and side effects
// out. BridgeConnection runs the effects (open/close the socket, timers); tests drive it directly.
import type { ConnectionStatus } from "./connection";
import type { Feature } from "./protocol";

export type LinkState =
  | { phase: "stopped" }
  /** Socket opening, or open and waiting for `hello`. */
  | { phase: "connecting"; attempt: number }
  | { phase: "online"; machine: string; server: string; features: readonly Feature[]; since: number }
  /** Waiting for the backoff timer before the next try. */
  | { phase: "waiting"; attempt: number; retryAt: number; reason: string }
  /** The bridge refused the token: stay down until a new pairing replaces this connection. */
  | { phase: "denied"; reason: string };

export type LinkEvent =
  | { type: "start" }
  | { type: "stop" }
  | { type: "hello"; machine: string; server: string; features: readonly Feature[] }
  | { type: "denied"; reason: string }
  /** The socket closed, failed, timed out, or stopped answering pings. */
  | { type: "lost"; reason: string }
  /** The backoff timer fired. */
  | { type: "timer" }
  /** A reason to try right away: app back in the foreground, network back, pull to refresh. */
  | { type: "wake" };

export type LinkEffect =
  | { type: "open" }
  | { type: "close" }
  | { type: "schedule"; ms: number }
  | { type: "cancelTimer" }
  /** Online but maybe silently dead (after a long background): ping now, expect a reply soon. */
  | { type: "probe" };

export interface LinkEnv {
  now: number;
  /** In [0, 1). */
  random: number;
}

export const BACKOFF_BASE_MS = 500;
export const BACKOFF_MAX_MS = 30_000;

/** Delay before try number `attempt` (1 = first retry): exponential, capped, "equal jitter"
 *  (between half and all of the step), so many phones never retry in lockstep. */
export function backoffDelay(attempt: number, random: number): number {
  const step = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(step / 2 + (step / 2) * random);
}

export function step(state: LinkState, event: LinkEvent, env: LinkEnv): { state: LinkState; effects: LinkEffect[] } {
  const same = { state, effects: [] as LinkEffect[] };
  if (event.type === "stop") {
    return state.phase === "stopped" ? same : { state: { phase: "stopped" }, effects: [{ type: "cancelTimer" }, { type: "close" }] };
  }
  if (event.type === "denied") {
    if (state.phase === "stopped") return same;
    return { state: { phase: "denied", reason: event.reason }, effects: [{ type: "cancelTimer" }, { type: "close" }] };
  }
  switch (state.phase) {
    case "stopped":
      return event.type === "start" ? { state: { phase: "connecting", attempt: 0 }, effects: [{ type: "open" }] } : same;
    case "connecting":
      if (event.type === "hello")
        return { state: { phase: "online", machine: event.machine, server: event.server, features: event.features, since: env.now }, effects: [] };
      if (event.type === "lost") return wait(state.attempt + 1, event.reason, env);
      return same; // wake/timer/start while a try is under way: let it finish
    case "online":
      // The first retry after losing a good link comes fast (attempt 1: 250-500 ms).
      if (event.type === "lost") return wait(1, event.reason, env);
      if (event.type === "wake") return { state, effects: [{ type: "probe" }] };
      return same;
    case "waiting":
      if (event.type === "timer" || event.type === "wake")
        return {
          state: { phase: "connecting", attempt: state.attempt },
          effects: event.type === "wake" ? [{ type: "cancelTimer" }, { type: "open" }] : [{ type: "open" }],
        };
      return same;
    case "denied":
      return same;
  }
}

function wait(attempt: number, reason: string, env: LinkEnv): { state: LinkState; effects: LinkEffect[] } {
  const ms = backoffDelay(attempt, env.random);
  return {
    state: { phase: "waiting", attempt, retryAt: env.now + ms, reason },
    effects: [{ type: "close" }, { type: "schedule", ms }],
  };
}

/** What the UI shows for a link state. */
export function toStatus(state: LinkState): ConnectionStatus {
  switch (state.phase) {
    case "stopped":
      return { kind: "idle" };
    case "connecting":
      return { kind: "connecting", attempt: state.attempt };
    case "online":
      return { kind: "online", machine: state.machine, server: state.server, features: state.features, since: state.since };
    case "waiting":
      return { kind: "offline", reason: state.reason, attempt: state.attempt, retryAt: state.retryAt };
    case "denied":
      return { kind: "denied", reason: state.reason };
  }
}
