// Toggles the Claude view (mods/claude-view) in a pane to the right of the focused Claude Code
// terminal: keys.json "mod.open:claude-view-split". Pressing it again closes the view pane in this
// tab. Opened as a 1-px popup only to run once; it closes itself at once and draws nothing.

import { View, div } from "gpui-kit";
import { props as given, focused, panes, terminals, run, closeOverlay, notify, checking } from "herdr";

/** The focused terminal, if it runs Claude Code on this computer. Same as in claude-view. */
function claudeTerminal() {
  const f = focused();
  const t = f?.shown ?? f?.terminal;
  if (!t || t.includes("/")) return null;
  return terminals().find((x) => x.address === t)?.program?.key === "claude" ? t : null;
}

export default class ClaudeViewSplit extends View {
  init(props, cx) {
    const overlay = (given() ?? props)?.overlay;
    cx.spawn(async () => {
      if (overlay) closeOverlay(overlay);
      if (checking()) return;
      const f = focused();
      const open = panes().find((p) => p.tab === f?.tab && p.mod === "claude-view");
      if (open) return run("pane.close", { pane: open.pane });
      const terminal = claudeTerminal();
      if (!terminal || !f?.pane)
        return notify({ title: "Claude view", body: "No Claude session here: the focused pane isn't running Claude Code.", level: "info", timeout: 4000 });
      run("pane.split", { direction: "right", pane: f.pane, mod: "claude-view", props: { terminal, tab: f.tab } });
      run("pane.focus", { pane: f.pane }); // the split takes the keyboard; give it back to Claude
    });
  }

  render() {
    return div();
  }
}
