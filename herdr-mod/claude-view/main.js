// Claude view: the readable, read-only view of a Claude Code session (herdr-claude-view's page).
//   As a dialog over the window, for the focused Claude terminal: keys.json "mod.open:claude-view".
//     Esc or the same key closes it.
//   As a pane beside a terminal, with props { terminal, tab } (claude-view-split opens it).
// The page is drawn by the shipped webview mod's native helper (mods/webview/herdr-web), the way
// that mod does it: paint the page area in a marker color and describe the page in
// data/herdr-web/views/<id>.json; the helper keeps a WebKit view over the marker.

import * as fs from "fs/promises";
import { View, div } from "gpui-kit";
import { props as given, focused, terminals, notify, closeOverlay, exec, home, appHome, theme, settings, checking } from "herdr";

const BASE = "http://127.0.0.1:7841";
const HELPER = "herdr-web";
const webDir = () => `${appHome()}/data/herdr-web`;

/** The focused terminal, if it runs Claude Code on this computer. Also in claude-view-split. */
function claudeTerminal() {
  const f = focused();
  const t = f?.shown ?? f?.terminal;
  if (!t || t.includes("/")) return null; // shortcut: this computer only; the server reads local transcripts
  return terminals().find((x) => x.address === t)?.program?.key === "claude" ? t : null;
}

/** As in mods/webview: the theme's background nudged per view, so the helper can find this rectangle. */
function markerOf(background, id) {
  const m = /^#([0-9a-f]{6})/i.exec(background ?? "");
  const n = parseInt(m ? m[1] : "1e1e1c", 16);
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const deltas = [1 + (h % 3), 1 + ((h >>> 2) % 3), 1 + ((h >>> 4) % 5)];
  return "#" + [n >> 16 & 255, n >> 8 & 255, n & 255]
    .map((c, i) => (c >= 128 ? c - deltas[i] : c + deltas[i]).toString(16).padStart(2, "0")).join("");
}

export default class ClaudeView extends View {
  init(props, cx) {
    const p = given() ?? props ?? {};
    const terminal = p.terminal ?? claudeTerminal();
    if (!terminal) {
      this.missing = true;
      if (!checking()) notify({ title: "Claude view", body: "No Claude session here: the focused terminal isn't running Claude Code.", level: "info", timeout: 4000 });
      if (p.overlay) cx.spawn(async () => closeOverlay(p.overlay));
      return;
    }
    this.id = `cv${Math.random().toString(36).slice(2, 10)}`;
    this.tab = p.tab ?? null; // a pane: lets the helper hide the page at once in another tab
    this.url = `${BASE}/t/${terminal}${p.overlay ? `?overlay=${encodeURIComponent(p.overlay)}` : ""}`;
    this.size = null;
    if (checking()) return;
    // The helper retries a page that doesn't load yet (no address bar), so the server can start meanwhile.
    exec(`${home()}/.local/bin/herdr-claude-view`, ["start"]).catch(() => {});
    cx.spawn(async () => {
      await fs.mkdir(`${webDir()}/views`, { recursive: true }).catch(() => {});
      this.write();
    });
  }

  write() {
    if (this.missing || this.closing || checking()) return;
    const zoom = Number(settings()?.zoom) > 0 ? Number(settings().zoom) : 1;
    const spec = { id: this.id, url: this.url, color: markerOf(theme().background, this.id), zoom, bar: false, tab: this.tab,
      w: this.size?.width ?? 0, h: this.size?.height ?? 0, nav: { seq: 0 } };
    fs.writeFile(`${webDir()}/views/${this.id}.json`, JSON.stringify(spec)).catch(() => {});
  }

  /** Starts the helper when no webview runs it yet (as mods/webview does). */
  ensureHelper(cx) {
    if (this.starting || checking() || terminals().some((x) => x.name === HELPER && x.state === "live")) return;
    this.starting = true;
    cx.spawn(async (cx) => {
      await exec("hc", ["run", "--bg", "--no-parent", "--no-notify", "--name", HELPER, "--", `${appHome()}/mods/webview/herdr-web`]).catch(() => {});
      this.starting = false;
      cx.notify();
    });
  }

  // The helper closes the page when its file goes.
  async close() {
    this.closing = true;
    if (this.id) await fs.unlink(`${webDir()}/views/${this.id}.json`).catch(() => {});
  }

  render(cx) {
    if (this.missing) return div();
    this.ensureHelper(cx);
    const t = theme();
    const look = `${t.background}|${settings()?.zoom}`;
    if (look !== this.look) {
      if (this.look) this.write();
      this.look = look;
    }
    return div().id("cv-page").size_full().bg(markerOf(t.background, this.id))
      .on_size_change((s) => {
        this.size = s;
        this.write();
      });
  }
}
