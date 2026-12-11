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
import { getToken, useMachines } from "@/state/machines";
import { UpdaterFollower } from "./follow";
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

/** Per computer and pairing: when it was last asked, so switching back and forth doesn't ask again. */
const lastChecks = new Map<string, number>();

/** Online to a bridge that serves GET /m/app (its hello lists "app"). An older bridge is never
 *  asked, so the row stays hidden; a plain 404 still reads as unsupported if one slips through. */
function offersApp(s: ReturnType<typeof connectionStore.getState>): boolean {
  return s.status.kind === "online" && s.features.includes("app");
}

const follower = new UpdaterFollower<Updater>({
  token: getToken,
  reset: (active) => useUpdate.setState({ state: { phase: "idle" }, demo: active?.kind === "demo" }),
  create: (target, key) =>
    new Updater({
      source: target.kind === "demo" ? new DemoUpdateSource() : new BridgeUpdateSource(target.url, target.token),
      installer: target.kind === "demo" ? demoInstaller() : androidInstaller,
      installedCode: installedCode(),
      now: Date.now,
      lastCheckAt: lastChecks.get(key),
      onChecked: (at) => lastChecks.set(key, at),
      onState: (state) => {
        if (follower.isCurrent(key)) useUpdate.setState({ state });
      },
    }),
});

/** Hold the updater for the active computer (Android only), then check if it is already online. */
async function follow(): Promise<void> {
  const { active, machines } = useMachines.getState();
  await follower.follow(Platform.OS === "android" ? active : null, machines);
  if (offersApp(connectionStore.getState())) void follower.current?.check("connect");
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
    void follow();
    const unsubMachines = useMachines.subscribe((s, prev) => {
      if (s.active !== prev.active || s.machines !== prev.machines) void follow();
    });
    const unsubStatus = connectionStore.subscribe((s, prev) => {
      if (offersApp(s) && !offersApp(prev)) void follower.current?.check("connect");
    });
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active" && offersApp(connectionStore.getState())) void follower.current?.check("foreground");
    });
    return () => {
      unsubMachines();
      unsubStatus();
      app.remove();
    };
  }, []);
}

// ------------------------------------------------------------------ actions for the UI

export const checkForUpdate = (reason: CheckReason = "manual") => follower.current?.check(reason);
export const downloadUpdate = () => follower.current?.download();
export const cancelUpdate = () => follower.current?.cancel();
export const installUpdate = () => follower.current?.install();
export const allowInstalls = () => follower.current?.allowInstalls();
