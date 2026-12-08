// What feed rows need from the chat screen: opening and closing rows (with the list kept still),
// and the session's folder for shorter paths.
import { createContext } from "react";

export interface FeedActions {
  toggle(id: string): void;
  isOpen(id: string): boolean;
  cwd: string | null;
}

export const FeedContext = createContext<FeedActions>({ toggle: () => {}, isOpen: () => false, cwd: null });
