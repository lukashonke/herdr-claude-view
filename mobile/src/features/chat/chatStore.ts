// What the chat keeps per terminal while the app runs, so it survives leaving and reopening a
// chat: the composer's draft (its text and pictures), sends the transcript doesn't show yet, a send the
// bridge couldn't finish (kept to put back), which rows are open, and where the reader was (a space's tabs switch chats in place).
// Keyed by computer and terminal (`chatKey`): terminal ids repeat across computers, and a draft
// typed for one computer's t3 must never show up in, or be sent to, another's.
// Memory only. No React Native imports.
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";

import type { Gate } from "@/client/protocol";
import type { PendingSend } from "./feed";
import { MAX_PICTURES, type DraftPicture } from "./pictures";

/** `<computer>:<terminal>`; the computer is a paired machine's id, or "demo". */
export type ChatKey = string & { readonly __chatKey: unique symbol };

export function chatKey(computer: string, terminal: string): ChatKey {
  return `${computer}:${terminal}` as ChatKey;
}

interface ChatUi {
  drafts: Readonly<Record<string, string>>;
  /** Pictures in the draft, in the order they were picked. */
  pictures: Readonly<Record<string, readonly DraftPicture[]>>;
  pending: Readonly<Record<string, readonly PendingSend[]>>;
  open: Readonly<Record<string, ReadonlySet<string>>>;
  /** At most one per chat: no send starts over an unsent one, and a later send replaces a kept one. */
  unfinished: Readonly<Record<string, UnfinishedSend>>;
}

/**
 * A send the bridge took but couldn't finish, with the message as it went (its pictures by their
 * bridge ids, which the bridge keeps), so the owner can have it back in the draft:
 *   unsent  pasted into Claude's input box and not submitted: the owner presses Enter or clears
 *           it before any other message goes (a send would paste over it)
 *   kept    the bridge couldn't confirm it went (it may sit in the box with someone's edits), or the
 *           owner cleared it out of the box: they put it back into the draft or dismiss it
 * Nothing is sent again or put back without the owner's tap.
 */
export interface UnfinishedSend {
  kind: "unsent" | "kept";
  /** What happened, for the notice (the bridge's words for a send). */
  reason: string;
  text: string;
  pictures: readonly DraftPicture[];
  /** unsent: the input box's gate when the send came back. Only a later meta can tell the box no
   *  longer holds the message (see unsentSettled in draft.ts). */
  seen: Gate | null;
}

export const chatUi = createStore<ChatUi>(() => ({ drafts: {}, pictures: {}, pending: {}, open: {}, unfinished: {} }));

const NONE: readonly PendingSend[] = [];
const NO_PICTURES: readonly DraftPicture[] = [];
const CLOSED: ReadonlySet<string> = new Set();

export const useDraft = (key: ChatKey) => useStore(chatUi, (s) => s.drafts[key] ?? "");
export const usePictures = (key: ChatKey) => useStore(chatUi, (s) => s.pictures[key] ?? NO_PICTURES);
export const getPictures = (key: ChatKey) => chatUi.getState().pictures[key] ?? NO_PICTURES;
export const usePending = (key: ChatKey) => useStore(chatUi, (s) => s.pending[key] ?? NONE);
export const useOpenRows = (key: ChatKey) => useStore(chatUi, (s) => s.open[key] ?? CLOSED);
export const useUnfinished = (key: ChatKey) => useStore(chatUi, (s) => s.unfinished[key] ?? null);
export const getUnfinished = (key: ChatKey) => chatUi.getState().unfinished[key] ?? null;

export function setUnfinished(key: ChatKey, u: UnfinishedSend | null) {
  chatUi.setState((s) => {
    if (!u && !s.unfinished[key]) return s;
    const { [key]: _, ...rest } = s.unfinished;
    return { unfinished: u ? { ...rest, [key]: u } : rest };
  });
}

/**
 * Move an unfinished send's message back into the draft: its text ahead of anything typed since,
 * its pictures (ready, with their bridge ids) ahead of any picked since. Refused, with the reason,
 * when the pictures wouldn't fit next to the draft's; nothing changes then.
 */
export function putBackUnfinished(key: ChatKey): { ok: true } | { ok: false; reason: string } {
  const s = chatUi.getState();
  const u = s.unfinished[key];
  if (!u) return { ok: true };
  const have = s.pictures[key] ?? NO_PICTURES;
  const over = have.length + u.pictures.length - MAX_PICTURES;
  if (over > 0) return { ok: false, reason: `A message takes at most ${MAX_PICTURES} pictures: remove ${over} from the draft first` };
  const typed = s.drafts[key] ?? "";
  const { [key]: _, ...unfinished } = s.unfinished;
  chatUi.setState({
    drafts: { ...s.drafts, [key]: [u.text, typed].filter((t) => t.trim()).join("\n") },
    pictures: { ...s.pictures, [key]: [...u.pictures, ...have] },
    unfinished,
  });
  return { ok: true };
}

export function setDraft(key: ChatKey, text: string) {
  chatUi.setState((s) => ({ drafts: { ...s.drafts, [key]: text } }));
}

function writePictures(key: ChatKey, fn: (list: readonly DraftPicture[]) => readonly DraftPicture[]) {
  chatUi.setState((s) => {
    const list = s.pictures[key] ?? NO_PICTURES;
    const next = fn(list);
    return next === list ? s : { pictures: { ...s.pictures, [key]: next } };
  });
}

export function addPicture(key: ChatKey, p: DraftPicture) {
  writePictures(key, (list) => [...list, p]);
}

/** Change one picture; a picture removed meanwhile stays removed. */
export function updatePicture(key: ChatKey, pictureKey: string, patch: Partial<DraftPicture>) {
  writePictures(key, (list) => (list.some((p) => p.key === pictureKey) ? list.map((p) => (p.key === pictureKey ? { ...p, ...patch } : p)) : list));
}

export function removePicture(key: ChatKey, pictureKey: string) {
  writePictures(key, (list) => (list.some((p) => p.key === pictureKey) ? list.filter((p) => p.key !== pictureKey) : list));
}

/** Empty the draft's pictures (they went with a send) and return them, to put back if it fails. */
export function takePictures(key: ChatKey): readonly DraftPicture[] {
  const list = getPictures(key);
  if (list.length) writePictures(key, () => NO_PICTURES);
  return list;
}

/** Put back pictures of a send that failed, ahead of any picked since. */
export function restorePictures(key: ChatKey, pictures: readonly DraftPicture[]) {
  if (!pictures.length) return;
  writePictures(key, (list) => [...pictures, ...list.filter((p) => !pictures.some((q) => q.key === p.key))]);
}

export function toggleRow(key: ChatKey, id: string) {
  chatUi.setState((s) => {
    const next = new Set(s.open[key] ?? CLOSED);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return { open: { ...s.open, [key]: next } };
  });
}

export function addPending(key: ChatKey, p: PendingSend) {
  chatUi.setState((s) => ({ pending: { ...s.pending, [key]: [...(s.pending[key] ?? NONE), p] } }));
}

export function updatePending(key: ChatKey, id: string, patch: Partial<PendingSend> | null) {
  chatUi.setState((s) => {
    const list = s.pending[key] ?? NONE;
    const next = patch === null ? list.filter((p) => p.id !== id) : list.map((p) => (p.id === id ? { ...p, ...patch } : p));
    return { pending: { ...s.pending, [key]: next } };
  });
}

/** Forget sends the transcript now shows (keeps the list from growing). */
export function prunePending(key: ChatKey, keep: readonly PendingSend[]) {
  const list = chatUi.getState().pending[key] ?? NONE;
  if (list.length === keep.length) return;
  const ids = new Set(keep.map((p) => p.id));
  chatUi.setState((s) => ({ pending: { ...s.pending, [key]: list.filter((p) => ids.has(p.id)) } }));
}

/** Drop every pending send of one chat: its session was replaced (/clear, a new session). */
export function clearPending(key: ChatKey) {
  if (!chatUi.getState().pending[key]?.length) return;
  chatUi.setState((s) => ({ pending: { ...s.pending, [key]: NONE } }));
}

/** A row and how far into it the top of the screen is (0 = its top edge, 0.5 = halfway), or the
 *  very top of the list ("Show earlier" in view). */
export type Place = { key: string; fraction: number } | { key: null; fraction: 0 };

// Not state: read once when a chat opens, written when it closes.
const places = new Map<ChatKey, Place>();

/** Where the reader left a chat; null: at the end (where a chat opens anyway). */
export function savePlace(key: ChatKey, place: Place | null) {
  if (place) places.set(key, place);
  else places.delete(key);
}

export function savedPlace(key: ChatKey): Place | null {
  return places.get(key) ?? null;
}

/** How long a tab's pick waits for its chat to open; later, the pick no longer counts. */
const TAB_SWITCH_MS = 2000;
let tabSwitch: { terminals: readonly string[]; at: number } | null = null;

/** A space's tab is switching to `terminal` (or, when two panes swap, to both of theirs): its
 *  chat resumes at the reader's place. Any other way into a chat (the list, a notification, a
 *  link) starts at the end. */
export function switchingTab(terminal: string | readonly string[], now = Date.now()) {
  tabSwitch = { terminals: typeof terminal === "string" ? [terminal] : terminal, at: now };
}

/** Whether `terminal`'s chat is opening from a tab. Answers once per terminal. */
export function takeTabSwitch(terminal: string, now = Date.now()): boolean {
  if (!tabSwitch || now - tabSwitch.at >= TAB_SWITCH_MS || !tabSwitch.terminals.includes(terminal)) return false;
  tabSwitch = { ...tabSwitch, terminals: tabSwitch.terminals.filter((t) => t !== terminal) };
  return true;
}

/** Forget everything kept for one computer (it was removed). */
export function forgetComputer(computer: string) {
  const prefix = `${computer}:`;
  const drop = <T,>(r: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith(prefix)));
  chatUi.setState((s) => ({ drafts: drop(s.drafts), pictures: drop(s.pictures), pending: drop(s.pending), open: drop(s.open), unfinished: drop(s.unfinished) }));
  for (const k of places.keys()) if (k.startsWith(prefix)) places.delete(k);
}
