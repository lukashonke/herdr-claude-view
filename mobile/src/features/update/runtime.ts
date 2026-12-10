// In-app update, the platform side: the bridge's /m/app over HTTP, the download into the app's
// cache, Android's installer, and the demo's stand-ins. One Updater per active computer; the
// Settings screen and the Settings button read its state from useUpdate.
import * as Application from "expo-application";
import * as Device from "expo-device";
import { Directory, File, Paths } from "expo-file-system";
import * as IntentLauncher from "expo-intent-launcher";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { create } from "zustand";

import { connectionStore } from "@/state/stores";
import { getToken, useMachines, type Active } from "@/state/machines";
import { classifyCheck, demoBuild, downloadReason, type AppBuild, type CheckReason, type UpdateState } from "./model";
import { Updater, type DownloadedFile, type Installer, type UpdateSource } from "./updater";

const APK_TYPE = "application/vnd.android.package-archive";
const CHECK_TIMEOUT_MS = 12_000;
/** Intent.FLAG_GRANT_READ_URI_PERMISSION: lets the installer read our content URI. */
const GRANT_READ = 1;

export interface UpdateStore {
  state: UpdateState;
  /** The demo's fake build: the installer step only pretends. */
  demo: boolean;
}

export const useUpdate = create<UpdateStore>(() => ({ state: { phase: "idle" }, demo: false }));

export const installedVersion = () => Application.nativeApplicationVersion ?? "0.0.0";
export const installedCode = () => Number.parseInt(Application.nativeBuildVersion ?? "", 10) || 0;

// ------------------------------------------------------------------ the bridge

function updatesDir(): Directory {
  return new Directory(Paths.cache, "updates");
}

function wrap(file: File): DownloadedFile {
  return {
    contentUri: file.contentUri,
    size: () => file.size,
    sha256: () => file.digest("SHA-256"),
    delete: () => {
      if (file.exists) file.delete();
    },
  };
}

class BridgeUpdateSource implements UpdateSource {
  constructor(
    private readonly base: string,
    private readonly token: string,
  ) {}

  async check() {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), CHECK_TIMEOUT_MS);
    try {
      const res = await fetch(`${this.base}/m/app`, { headers: this.headers(), signal: abort.signal });
      return classifyCheck(res.status, await res.text());
    } finally {
      clearTimeout(timer);
    }
  }

  async download(build: AppBuild, onProgress: (received: number, total: number) => void, signal: AbortSignal) {
    const dir = updatesDir();
    dir.create({ intermediates: true, idempotent: true });
    const file = new File(dir, `herdr-chat-${build.versionCode}.apk`);
    if (file.exists) file.delete();
    const task = File.createDownloadTask(`${this.base}/m/app/apk`, file, {
      headers: this.headers(),
      signal,
      onProgress: ({ bytesWritten, totalBytes }) => onProgress(bytesWritten, totalBytes),
    });
    try {
      const done = await task.downloadAsync();
      if (!done) throw new Error("The download was paused");
      return wrap(done);
    } catch (e) {
      if (file.exists) file.delete();
      throw new Error(downloadError(e));
    }
  }

  private headers() {
    return { Authorization: `Bearer ${this.token}`, Accept: "application/json" };
  }
}

function downloadError(e: unknown): string {
  return downloadReason(e instanceof Error ? e.message : String(e));
}

const androidInstaller: Installer = {
  canInstall: () => Device.isSideLoadingEnabledAsync(),
  async openSettings() {
    await IntentLauncher.startActivityAsync("android.settings.MANAGE_UNKNOWN_APP_SOURCES", {
      data: `package:${Application.applicationId ?? "dev.honke.herdrchat"}`,
    });
  },
  async install(file) {
    if (!file.contentUri) throw new Error("No file to install");
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", { data: file.contentUri, type: APK_TYPE, flags: GRANT_READ });
  },
};

// ------------------------------------------------------------------ the demo

/** A fake newer build: the download runs on a timer, and the installer only pretends. */
class DemoUpdateSource implements UpdateSource {
  async check() {
    await sleep(700);
    return { kind: "build" as const, build: demoBuild(installedVersion(), installedCode()) };
  }

  download(build: AppBuild, onProgress: (received: number, total: number) => void, signal: AbortSignal): Promise<DownloadedFile> {
    return new Promise((resolve, reject) => {
      const steps = 40;
      let step = 0;
      const timer = setInterval(() => {
        step++;
        onProgress(Math.round((build.bytes * step) / steps), build.bytes);
        if (step < steps) return;
        clearInterval(timer);
        resolve({ size: () => build.bytes, sha256: async () => build.sha256, delete: () => {} });
      }, 150);
      signal.addEventListener("abort", () => {
        clearInterval(timer);
        reject(new Error("cancelled"));
      });
    });
  }
}

function demoInstaller(): Installer {
  let allowed = false;
  return {
    canInstall: async () => allowed,
    async openSettings() {
      await sleep(400);
      allowed = true;
    },
    // Android's installer would open here; the demo stays on "installing" for a moment.
    install: () => sleep(5000),
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ the live updater

let current: Updater | null = null;
let currentKey: string | null = null;
/** Per computer: when it was last asked, so switching back and forth doesn't ask again. */
const lastChecks = new Map<string, number>();

function keyOf(active: Active): string | null {
  if (!active) return null;
  return active.kind === "demo" ? "demo" : `machine:${active.id}`;
}

/** Online to a bridge that serves GET /m/app (its hello lists "app"). An older bridge is never
 *  asked, so the row stays hidden; a plain 404 still reads as unsupported if one slips through. */
function offersApp(s: ReturnType<typeof connectionStore.getState>): boolean {
  return s.status.kind === "online" && s.features.includes("app");
}

async function follow(active: Active): Promise<void> {
  const key = keyOf(active);
  if (key === currentKey) return;
  current?.stop();
  current = null;
  currentKey = key;
  useUpdate.setState({ state: { phase: "idle" }, demo: active?.kind === "demo" });
  if (!active || !key || Platform.OS !== "android") return;

  let source: UpdateSource;
  let installer: Installer;
  if (active.kind === "demo") {
    source = new DemoUpdateSource();
    installer = demoInstaller();
  } else {
    const machine = useMachines.getState().machines.find((m) => m.id === active.id);
    const token = machine ? await getToken(machine.id) : null;
    if (currentKey !== key || !machine || !token) return;
    source = new BridgeUpdateSource(machine.url.replace(/\/+$/, ""), token);
    installer = androidInstaller;
  }
  current = new Updater({
    source,
    installer,
    installedCode: installedCode(),
    now: Date.now,
    lastCheckAt: lastChecks.get(key),
    onChecked: (at) => lastChecks.set(key, at),
    onState: (state) => {
      if (currentKey === key) useUpdate.setState({ state });
    },
  });
  if (offersApp(connectionStore.getState())) void current.check("connect");
}

/** Remove what an earlier run downloaded: after a successful update it is the old build's file. */
function clearDownloads() {
  try {
    const dir = updatesDir();
    if (dir.exists) dir.delete();
  } catch {
    // nothing to clean, or the cache is already gone
  }
}

/** Mount once at the root: follows the active computer, and checks on connect and on foreground. */
export function useUpdateLifecycle() {
  useEffect(() => {
    if (Platform.OS === "android") clearDownloads();
    void follow(useMachines.getState().active);
    const unsubMachines = useMachines.subscribe((s, prev) => {
      if (s.active !== prev.active || s.machines !== prev.machines) void follow(s.active);
    });
    const unsubStatus = connectionStore.subscribe((s, prev) => {
      if (offersApp(s) && !offersApp(prev)) void current?.check("connect");
    });
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active" && offersApp(connectionStore.getState())) void current?.check("foreground");
    });
    return () => {
      unsubMachines();
      unsubStatus();
      app.remove();
    };
  }, []);
}

// ------------------------------------------------------------------ actions for the UI

export const checkForUpdate = (reason: CheckReason = "manual") => current?.check(reason);
export const downloadUpdate = () => current?.download();
export const cancelUpdate = () => current?.cancel();
export const installUpdate = () => current?.install();
export const allowInstalls = () => current?.allowInstalls();
