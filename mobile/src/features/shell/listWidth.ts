// The wide layout's list pane: how wide it may be in a given window, how a drag on its edge maps
// to a width, and what letting go does. Pure, and the drag pieces are worklets, so the same code
// runs on the UI thread during a drag and under vitest.
import { LIST_PANE_WIDTH } from "@/theme/tokens";

/** The list never gets narrower than this: rows still fit a title and a time. */
export const LIST_MIN = 280;
/** The chat beside it never gets narrower than this. */
export const DETAIL_MIN = 360;
/** Letting go with the edge left of this hides the list. */
export const COLLAPSE_AT = 200;
/** One accessibility increment or decrement. */
export const LIST_STEP = 40;
/** Past the minimum the edge still follows the finger, at this fraction of the movement, so a
 *  drag toward collapsing visibly resists instead of stopping dead. */
const STRETCH = 0.35;

/** The widths a window allows. In a window too narrow for both minimums the list keeps its own. */
export function listWidthRange(window: number): { min: number; max: number } {
  "worklet";
  return { min: LIST_MIN, max: Math.max(LIST_MIN, Math.floor(window - DETAIL_MIN)) };
}

/** A saved (or default) width that fits this window. Folding, unfolding or rotating re-clamps. */
export function clampListWidth(width: number | null, window: number): number {
  "worklet";
  const { min, max } = listWidthRange(window);
  const w = width == null || !Number.isFinite(width) ? LIST_PANE_WIDTH : width;
  return Math.round(Math.min(max, Math.max(min, w)));
}

/** The width drawn while the finger holds the edge at `raw` dp from the left. */
export function dragListWidth(raw: number, window: number): number {
  "worklet";
  const { min, max } = listWidthRange(window);
  if (raw >= min) return Math.min(max, raw);
  return Math.max(COLLAPSE_AT * STRETCH, min - (min - raw) * STRETCH);
}

/** How close a drag is to hiding the list: 0 at the minimum, 1 at the collapse line. */
export function collapseProgress(raw: number): number {
  "worklet";
  if (raw >= LIST_MIN) return 0;
  return Math.min(1, (LIST_MIN - raw) / (LIST_MIN - COLLAPSE_AT));
}

export type Release = { collapse: true } | { collapse: false; width: number };

/** Letting go at `raw`: far enough left hides the list, anything else settles in range. */
export function releaseListWidth(raw: number, window: number): Release {
  "worklet";
  if (raw < COLLAPSE_AT) return { collapse: true };
  return { collapse: false, width: clampListWidth(raw, window) };
}

/** Accessibility's increment and decrement. */
export function stepListWidth(width: number, direction: 1 | -1, window: number): number {
  return clampListWidth(width + direction * LIST_STEP, window);
}

/** A saved width as a pref: a number in a sane range, else "never set" (the default). */
export function readListWidth(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= LIST_MIN && v <= 4000 ? Math.round(v) : null;
}
