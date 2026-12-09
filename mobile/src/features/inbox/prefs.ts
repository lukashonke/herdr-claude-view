// Inbox view state. The filter and the folded helper groups are remembered across launches; the
// search lives only in memory, but outside any screen, so it survives folding the phone (the
// list moves between the phone screen and the wide layout's left pane).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { InboxFilter } from "./model";

interface InboxPrefs {
  filter: InboxFilter;
  /** Parents whose helpers are folded away. */
  collapsed: string[];
  setFilter(filter: InboxFilter): void;
  toggleCollapsed(parent: string): void;
  /** Forget folds of parents that no longer have helpers. */
  pruneCollapsed(keep: ReadonlySet<string>): void;
}

export const useInboxPrefs = create<InboxPrefs>()(
  persist(
    (set, get) => ({
      filter: "all",
      collapsed: [],
      setFilter: (filter) => set({ filter }),
      toggleCollapsed: (parent) => {
        const { collapsed } = get();
        set({ collapsed: collapsed.includes(parent) ? collapsed.filter((p) => p !== parent) : [...collapsed, parent] });
      },
      pruneCollapsed: (keep) => {
        const { collapsed } = get();
        const next = collapsed.filter((p) => keep.has(p));
        if (next.length !== collapsed.length) set({ collapsed: next });
      },
    }),
    {
      name: "inbox.v1",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ filter, collapsed }) => ({ filter, collapsed }),
    },
  ),
);

interface InboxSearch {
  open: boolean;
  query: string;
  /** The person just opened search: the field takes focus (and the keyboard) once. A field that
   *  mounts again for another reason (a fold switches layouts) leaves the keyboard down. */
  focus: boolean;
  setQuery(query: string): void;
  setOpen(open: boolean): void;
  focused(): void;
}

export const useInboxSearch = create<InboxSearch>()((set) => ({
  open: false,
  query: "",
  focus: false,
  setQuery: (query) => set({ query }),
  setOpen: (open) => set(open ? { open, focus: true } : { open, query: "", focus: false }),
  focused: () => set({ focus: false }),
}));
