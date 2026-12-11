// Text in Claude's input box (Gate.draft) and the composer's send. The person must have seen the
// text before a send clears it: the composer's notice quotes it. Pure; tested in draft.test.ts.
import type { Connection } from "@/client/connection";
import type { Gate } from "@/client/protocol";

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
 * Only `refused` may put it back: anything else would paste a second copy.
 */
export function sendOutcome(g: Gate): "sent" | "unsent" | "unconfirmed" | "refused" {
  if (g.ok) return "sent";
  if (g.unsent) return "unsent";
  if (g.unconfirmed) return "unconfirmed";
  return "refused";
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
