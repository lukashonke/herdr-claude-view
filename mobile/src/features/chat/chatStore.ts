// What the chat keeps per terminal while the app runs, so it survives leaving and reopening a
// chat: the composer's draft, sends the transcript doesn't show yet, and which rows are open.
// Memory only. No React Native imports.
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";

import type { PendingSend } from "./feed";

interface ChatUi {
  drafts: Readonly<Record<string, string>>;
  pending: Readonly<Record<string, readonly PendingSend[]>>;
  open: Readonly<Record<string, ReadonlySet<string>>>;
}

export const chatUi = createStore<ChatUi>(() => ({ drafts: {}, pending: {}, open: {} }));

const NONE: readonly PendingSend[] = [];
const CLOSED: ReadonlySet<string> = new Set();

export const useDraft = (terminal: string) => useStore(chatUi, (s) => s.drafts[terminal] ?? "");
export const usePending = (terminal: string) => useStore(chatUi, (s) => s.pending[terminal] ?? NONE);
export const useOpenRows = (terminal: string) => useStore(chatUi, (s) => s.open[terminal] ?? CLOSED);

export function setDraft(terminal: string, text: string) {
  chatUi.setState((s) => ({ drafts: { ...s.drafts, [terminal]: text } }));
}

export function toggleRow(terminal: string, id: string) {
  chatUi.setState((s) => {
    const next = new Set(s.open[terminal] ?? CLOSED);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return { open: { ...s.open, [terminal]: next } };
  });
}

export function addPending(terminal: string, p: PendingSend) {
  chatUi.setState((s) => ({ pending: { ...s.pending, [terminal]: [...(s.pending[terminal] ?? NONE), p] } }));
}

export function updatePending(terminal: string, id: string, patch: Partial<PendingSend> | null) {
  chatUi.setState((s) => {
    const list = s.pending[terminal] ?? NONE;
    const next = patch === null ? list.filter((p) => p.id !== id) : list.map((p) => (p.id === id ? { ...p, ...patch } : p));
    return { pending: { ...s.pending, [terminal]: next } };
  });
}

/** Forget sends the transcript now shows (keeps the list from growing). */
export function prunePending(terminal: string, keep: readonly PendingSend[]) {
  const list = chatUi.getState().pending[terminal] ?? NONE;
  if (list.length === keep.length) return;
  const ids = new Set(keep.map((p) => p.id));
  chatUi.setState((s) => ({ pending: { ...s.pending, [terminal]: list.filter((p) => ids.has(p.id)) } }));
}
