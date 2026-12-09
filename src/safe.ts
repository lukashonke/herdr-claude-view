// The server runs the desktop page and the phone API in one process, and Bun exits on an uncaught
// error: a transcript that vanishes mid-read must not take both down. Callbacks from timers and
// promises are wrapped where they start, and the process logs anything that still gets through.

/** `f` with its errors (thrown or rejected) logged instead of escaping. */
export function safely<A extends unknown[]>(what: string, f: (...args: A) => unknown): (...args: A) => void {
  return (...args: A) => {
    try {
      const r = f(...args);
      if (r instanceof Promise) r.catch((err) => console.error(`${what}:`, err));
    } catch (err) {
      console.error(`${what}:`, err);
    }
  };
}

let installed = false;

/** Log uncaught errors and rejected promises and keep serving. */
export function keepServing() {
  if (installed) return;
  installed = true;
  process.on("uncaughtException", (err) => console.error("uncaught error (still serving):", err));
  process.on("unhandledRejection", (err) => console.error("unhandled rejection (still serving):", err));
}
