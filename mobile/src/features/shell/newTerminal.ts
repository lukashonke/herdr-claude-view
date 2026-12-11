// A new terminal in a space, started from the phone: the steps from Start to the terminal showing
// up in the agents list (the bridge answers with its id at once, the terminal itself arrives with
// the next agents frame). Pure, so vitest covers it; NewTerminalSheet drives it.

/** After this long the sheet says the terminal is taking longer than usual (it keeps waiting). */
export const ARRIVE_MS = 15_000;
/** The longest "Run" line the bridge takes. */
export const RUN_MAX = 1000;
/** One-tap "Run" lines. They are typed into an interactive login shell, so a shell alias of the
 *  computer's owner (claudet) works like a program. */
export const RUN_PRESETS = ["claude", "claudet"] as const;

/**
 * Once the bridge has started the terminal (answered with its id), the launch only waits: it is
 * never offered again, so a retry can't start a second shell. `slow` changes the wording only.
 * Failed is for a refusal or a request that didn't get through, where Start again is safe.
 */
export type Launch =
  | { phase: "idle" }
  /** Asked the bridge; no answer yet. */
  | { phase: "starting"; at: number; slow: boolean }
  /** The bridge started it; waiting for it in the agents list. */
  | { phase: "waiting"; id: string; at: number; slow: boolean }
  /** It is in the list: go to it. */
  | { phase: "arrived"; id: string }
  | { phase: "failed"; reason: string };

export const IDLE: Launch = { phase: "idle" };

export function started(now: number): Launch {
  return { phase: "starting", at: now, slow: false };
}

/** Whether Start may be pressed: nothing asked yet, or the last ask was refused or didn't get
 *  through. Never while one is asked or started. */
export function canStart(l: Launch): boolean {
  return l.phase === "idle" || l.phase === "failed";
}

/** The bridge's answer (or the request's failure). Only an asked launch takes one. */
export function answered(l: Launch, r: { ok: true; id: string } | { ok: false; reason: string }): Launch {
  if (l.phase !== "starting") return l;
  return r.ok ? { phase: "waiting", id: r.id, at: l.at, slow: l.slow } : { phase: "failed", reason: r.reason || "Herdr didn't start the terminal." };
}

/** Each agents frame and each clock tick: arrived once the list has it, however long that took;
 *  slow once it takes longer than ARRIVE_MS from Start (a slow answer doesn't extend it). */
export function check(l: Launch, has: (id: string) => boolean, now: number): Launch {
  if (l.phase === "waiting" && has(l.id)) return { phase: "arrived", id: l.id };
  if ((l.phase === "waiting" || l.phase === "starting") && !l.slow && now - l.at > ARRIVE_MS) return { ...l, slow: true };
  return l;
}

/** The "Run" line as sent: one line (the bridge refuses line breaks), trimmed, nothing for blank. */
export function runLine(text: string): string | undefined {
  const t = text.replace(/[\r\n]+/g, " ").trim().slice(0, RUN_MAX);
  return t === "" ? undefined : t;
}

/** A remembered "Run" line as a pref. */
export function readRun(v: unknown): string {
  return typeof v === "string" ? v.slice(0, RUN_MAX) : "";
}
