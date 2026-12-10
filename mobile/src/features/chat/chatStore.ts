// What the chat keeps per terminal while the app runs, so it survives leaving and reopening a
// chat: the composer's draft, sends the transcript doesn't show yet, which rows are open, and
// where the reader was (a space's tabs switch chats in place).
// Keyed by computer and terminal (`chatKey`): terminal ids repeat across computers, and a draft
// typed for one computer's t3 must never show up in, or be sent to, another's.
// Memory only. No React Native imports.
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";

import type { PendingSend } from "./feed";

/** `<computer>:<terminal>`; the computer is a paired machine's id, or "demo". */
export type ChatKey = string & { readonly __chatKey: unique symbol };

export function chatKey(computer: string, terminal: string): ChatKey {
  return `${computer}:${terminal}` as ChatKey;
}

interface ChatUi {
  drafts: Readonly<Record<string, string>>;
  pending: Readonly<Record<string, readonly PendingSend[]>>;
  open: Readonly<Record<string, ReadonlySet<string>>>;
}

export const chatUi = createStore<ChatUi>(() => ({ drafts: {}, pending: {}, open: {} }));

const NONE: readonly PendingSend[] = [];
const CLOSED: ReadonlySet<string> = new Set();

export const useDraft = (key: ChatKey) => useStore(chatUi, (s) => s.drafts[key] ?? "");
export const usePending = (key: ChatKey) => useStore(chatUi, (s) => s.pending[key] ?? NONE);
export const useOpenRows = (key: ChatKey) => useStore(chatUi, (s) => s.open[key] ?? CLOSED);

export function setDraft(key: ChatKey, text: string) {
  chatUi.setState((s) => ({ drafts: { ...s.drafts, [key]: text } }));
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
let tabSwitch: { terminal: string; at: number } | null = null;

/** A space's tab is switching to `terminal`: its chat resumes at the reader's place. Any other
 *  way into a chat (the list, a notification, a link) starts at the end. */
export function switchingTab(terminal: string, now = Date.now()) {
  tabSwitch = { terminal, at: now };
}

/** Whether `terminal`'s chat is opening from a tab. Answers once. */
export function takeTabSwitch(terminal: string, now = Date.now()): boolean {
  const hit = tabSwitch !== null && tabSwitch.terminal === terminal && now - tabSwitch.at < TAB_SWITCH_MS;
  if (hit) tabSwitch = null;
  return hit;
}

/** Forget everything kept for one computer (it was removed). */
export function forgetComputer(computer: string) {
  const prefix = `${computer}:`;
  const drop = <T,>(r: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith(prefix)));
  chatUi.setState((s) => ({ drafts: drop(s.drafts), pending: drop(s.pending), open: drop(s.open) }));
  for (const k of places.keys()) if (k.startsWith(prefix)) places.delete(k);
}
