import { useMachines } from "@/state/machines";
import { chatKey, type ChatKey } from "./chatStore";

/** The chat's key in chatStore: the active computer and the terminal. */
export function useChatKey(terminal: string): ChatKey {
  const computer = useMachines((s) => (s.active === null ? "" : s.active.kind === "demo" ? "demo" : s.active.id));
  return chatKey(computer, terminal);
}
