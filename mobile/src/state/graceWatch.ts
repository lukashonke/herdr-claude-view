// A chat's watch on the bridge, held only while the chat is visible. A chat covered by another
// screen (deeper in the stack, or the wide layout's pane showing another agent) lets its watch
// go after a grace period, so a phone never runs into the bridge's per-phone session limit with
// chats nobody looks at; the bridge keeps the session warm for a quick re-watch. Becoming
// visible again watches at once. Pure; timers injected for tests.

export const WATCH_GRACE_MS = 10_000;

export interface GraceTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export class GraceWatch {
  private release: (() => void) | null = null;
  private timer: unknown = null;
  private disposed = false;

  constructor(
    /** Starts the watch; returns its release. */
    private readonly watch: () => () => void,
    private readonly graceMs = WATCH_GRACE_MS,
    private readonly timers: GraceTimers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) },
  ) {}

  /** Whether a watch is held now (also during the grace period). */
  get watching(): boolean {
    return this.release !== null;
  }

  setVisible(visible: boolean) {
    if (this.disposed) return;
    if (visible) {
      this.cancelTimer();
      this.release ??= this.watch();
    } else if (this.release && this.timer === null) {
      this.timer = this.timers.setTimeout(() => {
        this.timer = null;
        this.stop();
      }, this.graceMs);
    }
  }

  /** The chat is gone: let the watch go now. */
  dispose() {
    this.disposed = true;
    this.cancelTimer();
    this.stop();
  }

  private stop() {
    const r = this.release;
    this.release = null;
    r?.();
  }

  private cancelTimer() {
    if (this.timer === null) return;
    this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
}
