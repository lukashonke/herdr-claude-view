// In-app update, the steps: check the computer, download with progress, verify size and hash,
// then hand the file to Android's installer (asking once for "install unknown apps"). The
// platform pieces (HTTP, files, the installer) come in as interfaces, so the tests drive it with
// fakes; runtime.ts wires the real ones.
import { shouldCheck, updateStep, type AppBuild, type CheckReason, type CheckResult, type UpdateEvent, type UpdateState } from "./model";

/** A downloaded file on the phone. */
export interface DownloadedFile {
  /** Android: the content URI the package installer reads the file through. */
  contentUri?: string;
  size(): number;
  sha256(): Promise<string>;
  delete(): void;
}

/** Where builds come from: the paired computer's bridge, or the demo. */
export interface UpdateSource {
  check(): Promise<CheckResult>;
  /** Download `build`; reports progress; rejects when `signal` aborts (the partial file removed). */
  download(build: AppBuild, onProgress: (received: number, total: number) => void, signal: AbortSignal): Promise<DownloadedFile>;
}

export interface Installer {
  /** Whether Android lets this app open the package installer ("install unknown apps"). */
  canInstall(): Promise<boolean>;
  /** Open this app's "install unknown apps" switch; resolves when the person comes back. */
  openSettings(): Promise<void>;
  /** Open Android's installer on the file; resolves when it closes without replacing the app. */
  install(file: DownloadedFile): Promise<void>;
}

export interface UpdaterDeps {
  source: UpdateSource;
  installer: Installer;
  installedCode: number;
  now(): number;
  onState(s: UpdateState): void;
  /** When this computer was last checked (shared across Updaters, so switching back doesn't re-ask). */
  lastCheckAt?: number;
  onChecked?(at: number): void;
}

export class Updater {
  private s: UpdateState = { phase: "idle" };
  private lastCheckAt: number | undefined;
  private checking: Promise<void> | null = null;
  private abort: AbortController | null = null;
  private file: DownloadedFile | null = null;
  private stopped = false;
  /** Between a tap on Install and the phase it leads to (canInstall is async). */
  private installing = false;
  private inSettings = false;
  /** Between a tap on Download and the download's start (the computer is asked first). */
  private asking = false;

  constructor(private readonly deps: UpdaterDeps) {
    this.lastCheckAt = deps.lastCheckAt;
  }

  get state(): UpdateState {
    return this.s;
  }

  /** Ask the computer for its build, unless asked within the hour (a manual check always runs). */
  check(reason: CheckReason): Promise<void> {
    if (this.checking) return this.checking;
    const now = this.deps.now();
    if (!shouldCheck(this.lastCheckAt, now, reason)) return Promise.resolve();
    this.lastCheckAt = now;
    this.deps.onChecked?.(now);
    this.dispatch({ type: "checkStarted", manual: reason === "manual" });
    this.checking = this.deps.source
      .check()
      .then(
        (result) => this.dispatch({ type: "checked", result, installedCode: this.deps.installedCode, now: this.deps.now() }),
        (e: unknown) => this.dispatch({ type: "checkFailed", reason: errorText(e) }),
      )
      .finally(() => {
        this.checking = null;
      });
    return this.checking;
  }

  /** Download the offered build, verify it, and go on to install. */
  async download(): Promise<void> {
    const s = this.s;
    if (s.phase !== "available" && s.phase !== "downloadFailed" && s.phase !== "mismatch") return;
    // The computer may hold a newer build than the one offered a while ago: its file would never
    // match the old offer's size and hash. Ask again first, and go on with what it says now.
    if (this.asking) return; // a second tap while the first still asks
    this.asking = true;
    const build = await this.freshOffer(s.build).finally(() => (this.asking = false));
    if (!build) return;
    this.dropFile();
    const abort = new AbortController();
    this.abort = abort;
    this.dispatch({ type: "downloadStarted" });
    let file: DownloadedFile;
    try {
      file = await this.deps.source.download(build, (received, total) => this.dispatch({ type: "progress", received, total }), abort.signal);
    } catch (e) {
      if (this.abort !== abort) return; // superseded or stopped
      this.abort = null;
      this.dispatch(abort.signal.aborted ? { type: "cancelled" } : { type: "downloadFailed", reason: errorText(e) });
      return;
    }
    if (this.abort !== abort || abort.signal.aborted) {
      file.delete();
      return;
    }
    this.abort = null;
    this.dispatch({ type: "downloaded" });
    let ok = false;
    try {
      ok = file.size() === build.bytes && (await file.sha256()).toLowerCase() === build.sha256;
    } catch (e) {
      file.delete();
      this.dispatch({ type: "downloadFailed", reason: `Couldn't read the download (${errorText(e)})` });
      return;
    }
    if (this.stopped) {
      file.delete();
      return;
    }
    if (!ok) {
      file.delete();
      this.dispatch({ type: "verified", ok: false });
      return;
    }
    this.file = file;
    this.dispatch({ type: "verified", ok: true });
    await this.install();
  }

  /** The build the computer offers right now; the one in hand when it can't be asked. Null when
   *  there is nothing to download any more (the state then says why). */
  private async freshOffer(known: AppBuild): Promise<AppBuild | null> {
    let result: CheckResult;
    try {
      result = await this.deps.source.check();
    } catch {
      return known;
    }
    if (this.stopped) return null;
    this.dispatch({ type: "checked", result, installedCode: this.deps.installedCode, now: this.deps.now() });
    const s = this.s;
    return s.phase === "available" || s.phase === "downloadFailed" || s.phase === "mismatch" ? s.build : null;
  }

  /** Stop a running download; the partial file is removed and the offer stays. */
  cancel(): void {
    const abort = this.abort;
    if (!abort) return;
    abort.abort();
  }

  /** Hand the verified file to Android's installer, or ask for the install permission first.
   *  A second tap while the first is still asking Android is ignored, so the installer opens once. */
  async install(): Promise<void> {
    if (this.installing) return;
    if (this.s.phase !== "ready" && this.s.phase !== "permission") return;
    const file = this.file;
    if (!file) return;
    this.installing = true;
    try {
      if (!(await this.deps.installer.canInstall())) {
        this.dispatch({ type: "needsPermission" });
        return;
      }
      this.dispatch({ type: "installStarted" });
      try {
        // Resolves only when the installer closes without replacing the app: a successful update
        // ends this process.
        await this.deps.installer.install(file);
      } catch {
        // The installer couldn't be opened: offer the install again.
      }
      this.dispatch({ type: "installerClosed" });
    } finally {
      this.installing = false;
    }
  }

  /** Open Android's "install unknown apps" switch; when the person comes back allowed, install. */
  async allowInstalls(): Promise<void> {
    if (this.inSettings || this.s.phase !== "permission") return;
    this.inSettings = true;
    try {
      await this.deps.installer.openSettings();
    } finally {
      this.inSettings = false;
    }
    if (this.stopped || this.s.phase !== "permission") return;
    if (await this.deps.installer.canInstall()) await this.install();
  }

  /** The person left this computer: abandon a download (the verified file stays for the next try). */
  stop(): void {
    this.stopped = true;
    this.abort?.abort();
    this.abort = null;
  }

  private dropFile() {
    this.file?.delete();
    this.file = null;
  }

  private dispatch(e: UpdateEvent) {
    if (this.stopped) return;
    const next = updateStep(this.s, e);
    if (next === this.s) return;
    this.s = next;
    this.deps.onState(next);
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
