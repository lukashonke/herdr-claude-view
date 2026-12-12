// What Claude Code says is running behind the chat, read off the mode line at the bottom of its
// screen ("⏵⏵ auto mode on · 6 background tasks · ← 12 agents · ↓ to manage"). The numbers and
// the words are Claude's own: one shell reads "1 shell", several kinds together "background
// tasks", and "agents" counts the agents of the session as its own list below the line does.
import type { Background } from "./protocol.ts";

// Codex counts its own on the line above its input box: "1 background terminal running · /ps to view".
const SEGMENT = /^(\d{1,4}) (shells?|bash(?:es)?|background tasks?|background terminals?|tasks?|monitors?|workflows?|agents?)(?: running)?$/;
/** The mode line is the last or the last but one line; under it only the agent list can follow. */
const LOOK_BACK = 14;

export function backgroundOf(screen: string): Background[] {
  const lines = screen.split("\n").map((l) => l.trim()).filter(Boolean).slice(-LOOK_BACK);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes("·")) continue;
    const found: Background[] = [];
    for (const part of line.split("·")) {
      const m = SEGMENT.exec(part.replace(/^[\s←]+/, "").trim());
      if (m && Number(m[1]) > 0) found.push({ count: Number(m[1]), label: m[2]! });
    }
    if (found.length) return found;
  }
  return [];
}
