// What feed rows need from the chat screen: opening and closing rows (with the list kept still),
// and the session's folder for shorter paths.
import { createContext } from "react";

export interface FeedActions {
  toggle(id: string): void;
  isOpen(id: string): boolean;
  cwd: string | null;
  /** False while the chat is covered or the app is in the background: animations pause. */
  animate: boolean;
  /** The chat's ChatKey (the picture viewer says which chat it was opened from). */
  chat: string;
}

export const FeedContext = createContext<FeedActions>({ toggle: () => {}, isOpen: () => false, cwd: null, animate: true, chat: "" });
