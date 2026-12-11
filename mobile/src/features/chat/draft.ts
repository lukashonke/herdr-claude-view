// Text in Claude's input box (Gate.draft) and the composer's send. The person must have seen the
// text before a send clears it: the composer's notice quotes it. Pure; tested in draft.test.ts.
import type { Connection } from "@/client/connection";
import type { Gate } from "@/client/protocol";
import type { UnfinishedSend } from "./chatStore";
import type { DraftPicture } from "./pictures";

/** The input box's text from a gate, when that text is all that stops a send. */
export function gateDraft(gate: Gate | null): string | null {
  return gate && !gate.ok && gate.draft ? gate.draft : null;
}

/**
 * What a tap on Send does. `current`: the input box's text now (from the latest meta); `shown`:
 * the text the notice showed when the person tapped. Text the person hasn't seen yet (the meta
 * that reported it came after the last render) is shown first, never cleared unseen.
 */
export function sendStep(current: string | null, shown: string | null): "send" | "send-over-draft" | "show-draft" {
  if (current === null) return "send";
  return current === shown ? "send-over-draft" : "show-draft";
}

/**
 * Send, clearing the input box first when the person saw text there: typed text would otherwise
 * be joined to the message. A grey suggestion survives the clear, and the send over it replaces it.
 */
export async function deliver(
  connection: Pick<Connection, "send" | "clearDraft">,
  terminal: string,
  body: string,
  overDraft: boolean,
  attachments: readonly string[] = [],
): Promise<Gate> {
  const pictures = attachments.length ? { attachments: [...attachments] } : {};
  if (!overDraft) return attachments.length ? connection.send(terminal, body, pictures) : connection.send(terminal, body);
  const c = await connection.clearDraft(terminal);
  if (!c.ok) return { ok: false, reason: c.reason };
  return connection.send(terminal, body, { overDraft: true, ...pictures });
}

/** The input box's text for the notice: whitespace runs as one space, cut to `max` characters. */
export function quoteDraft(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * What a send's answer means for the message. `sent`: it went. `unsent`: it was pasted but Claude
 * Code lost the Enter, so it waits untouched in the input box (Enter sends it). `unconfirmed`: it
 * may have gone or may sit in the box with someone's edits (the box changed at the desktop, or
 * typing it in timed out). `refused`: nothing was typed, so the message goes back into the field.
 * Only `refused` puts it back on its own: for the others the composer keeps the message aside
 * (chatStore's UnfinishedSend), since a second send would paste a second copy.
 */
export function sendOutcome(g: Gate): "sent" | "unsent" | "unconfirmed" | "refused" {
  if (g.ok) return "sent";
  if (g.unsent) return "unsent";
  if (g.unconfirmed) return "unconfirmed";
  return "refused";
}

/** The notice for an unsent message the owner cleared out of the box. */
export const CLEARED_REASON = "Cleared from Claude's input box, so it wasn't sent";

/** The notice for an unsent message whose box changed before the send's answer came back. */
export const BOX_CHANGED_REASON = "Couldn't confirm the message was sent: Claude's input box changed in the terminal; check it there";

/** The session's input-box gate around a send: `before` when the send started, `now` (and whether
 *  the meta is fresh) when its answer came back. */
export interface BoxAround {
  before: Gate | null;
  now: Gate | null;
  fresh: boolean;
}

/**
 * What the composer keeps of a send the bridge answered with `g`: an unsent message (with the
 * gate seen at the answer) or an unconfirmed one, to offer Enter or Put back. Null for a send that
 * went (it replaces any kept one) or was refused (it goes back into the field).
 * The bridge sends a meta only when it changes, so one that came during the send (the person
 * pressed Enter or cleared the box at the desktop while the bridge was retrying) may be the last:
 * when it already shows the box without the message, the message counts as unconfirmed (it may
 * have gone), never unsent, which would hold Send off for good.
 */
export function unfinishedAfter(g: Gate, message: { text: string; pictures: readonly DraftPicture[] }, box: BoxAround): UnfinishedSend | null {
  const outcome = sendOutcome(g);
  if (g.ok || (outcome !== "unsent" && outcome !== "unconfirmed")) return null;
  if (outcome === "unconfirmed") return { kind: "kept", reason: g.reason, ...message, seen: null };
  const unsent: UnfinishedSend = { kind: "unsent", reason: g.reason, ...message, seen: box.before };
  if (unsentSettled(unsent, box.now, box.fresh)) return { kind: "kept", reason: BOX_CHANGED_REASON, ...message, seen: null };
  return { ...unsent, seen: box.now };
}

/** An unsent message the owner cleared out of the box: kept to put back. */
export function clearedUnsent(u: UnfinishedSend): UnfinishedSend {
  return { ...u, kind: "kept", reason: CLEARED_REASON, seen: null };
}

/** The kept message for its notice: how many pictures, and the text quoted. */
export function quoteMessage(text: string, pictures: number): string {
  const count = pictures === 0 ? null : pictures === 1 ? "1 picture" : `${pictures} pictures`;
  return [count, quoteDraft(text) || null].filter(Boolean).join(" · ");
}

/**
 * A send that failed with an error (not a Gate): whether the bridge no longer has its pictures
 * (404 "A picture is no longer on the computer…", they can be uploaded again) or no longer has the
 * terminal (404 "not a live … terminal", it ended). Anything else is the error's own message.
 */
export function sendFailure(e: unknown, withPictures: boolean): { reason: string; picturesGone: boolean } {
  const message = e instanceof Error ? e.message : String(e);
  const status = (e as { status?: unknown } | null)?.status;
  if (status !== 404) return { reason: message, picturesGone: false };
  if (withPictures && /picture/i.test(message)) return { reason: message, picturesGone: true };
  if (/terminal/i.test(message)) return { reason: "This terminal has ended, so the message wasn't sent", picturesGone: false };
  return { reason: message, picturesGone: false };
}

const flat = (s: string) => s.replace(/\s+/g, "");

/** Whether the input box's text still shows the message: one of its picture markers, a pasted-text
 *  marker (Claude Code folds a long paste into one), or the message's start (spaces aside: the box
 *  wraps lines). */
function boxHolds(box: string, text: string, pictures: number): boolean {
  if (pictures > 0 && /\[Image #\d+\]/.test(box)) return true;
  if (/\[Pasted text #\d+/.test(box)) return true;
  const start = flat(text).slice(0, 40);
  return start.length > 0 && flat(box).includes(start);
}

/**
 * Whether the session's meta shows Claude's input box no longer holds an unsent message: the box is
 * empty (Enter was pressed or it was cleared at the desktop) or holds other text. Only a fresh
 * meta newer than the one seen when the send came back counts. A closed gate without box text (a
 * prompt covers the box) can't tell, so the message stays unsent.
 */
export function unsentSettled(u: { text: string; pictures: readonly unknown[]; seen: Gate | null }, gate: Gate | null, fresh: boolean): boolean {
  if (!fresh || !gate || gate === u.seen) return false;
  if (gate.ok) return true;
  return !!gate.draft && !boxHolds(gate.draft, u.text, u.pictures.length);
}
