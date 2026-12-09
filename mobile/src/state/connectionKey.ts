// Which connection the app should hold. Pure (no React Native), so it is unit-tested.
import type { Active, Machine } from "./machines";

/**
 * Changes whenever the live connection must be rebuilt: another machine, the demo, or a new token
 * for the same machine (pairing again after `pair --rotate` keeps the machine's id).
 */
export function connectionKey(active: Active, machines: readonly Machine[]): string {
  if (active === null) return "";
  if (active.kind === "demo") return "demo";
  const pairedAt = machines.find((m) => m.id === active.id)?.pairedAt ?? 0;
  return `${active.id}@${pairedAt}`;
}
