// Inbox view state. The filter, the folded helper groups, the List options and the wide layout's
// list width and hidden state are remembered across launches; the search lives only in memory,
// but outside any screen, so it survives folding the phone (the list moves between the phone
// screen and the wide layout's left pane).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";

import type { Sidebar } from "@/client/protocol";
import type { InboxFilter } from "./model";
import { PREFS_VERSION, readSavedPrefs, setShowOption, type ListOptions, type SavedPrefs, type ShowOptions } from "./options";
import { lapseHold, pickWorkspace, setMatchMac, type WorkspaceChoice } from "./spaces";

interface InboxPrefs extends SavedPrefs {
  setFilter(filter: InboxFilter): void;
  toggleCollapsed(parent: string): void;
  /** Forget folds of parents that no longer have helpers. */
  pruneCollapsed(keep: ReadonlySet<string>): void;
  setOption<K extends "view" | "groupBy" | "sort" | "density">(key: K, value: ListOptions[K]): void;
  setShow(key: keyof ShowOptions, value: boolean): void;
  /** The workspace switch, or the sheet's Workspace row. */
  pickWorkspace(sidebar: Sidebar | null, choice: WorkspaceChoice): void;
  setMatchMac(sidebar: Sidebar | null, on: boolean): void;
  setListWidth(width: number | null): void;
  setListHidden(hidden: boolean): void;
  /** The desktop's sidebar changed: a hold made on the phone ends when the desktop switches. */
  sidebarChanged(sidebar: Sidebar | null): void;
}

const workspacePrefs = (s: SavedPrefs) => ({ matchMac: s.matchMac, workspace: s.workspace, base: s.base });

export const useInboxPrefs = create<InboxPrefs>()(
  persist(
    (set, get) => ({
      ...readSavedPrefs({}),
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
      setOption: (key, value) => set({ [key]: value }),
      setShow: (key, value) => set(setShowOption(get(), key, value)),
      pickWorkspace: (sidebar, choice) => set(pickWorkspace(sidebar, workspacePrefs(get()), choice)),
      setMatchMac: (sidebar, on) => set(setMatchMac(sidebar, workspacePrefs(get()), on)),
      setListWidth: (listWidth) => set({ listWidth }),
      setListHidden: (listHidden) => set({ listHidden }),
      sidebarChanged: (sidebar) => {
        const now = workspacePrefs(get());
        const next = lapseHold(sidebar, now);
        if (next !== now) set(next);
      },
    }),
    {
      // The key keeps its v1 name; `version` tells the saved shapes apart.
      name: "inbox.v1",
      version: PREFS_VERSION,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ filter, collapsed, listWidth, listHidden, matchMac, workspace, base, view, groupBy, sort, density, show }): SavedPrefs => ({
        filter,
        collapsed,
        listWidth,
        listHidden,
        matchMac,
        workspace,
        base,
        view,
        groupBy,
        sort,
        density,
        show,
      }),
      // Any saved shape, old or damaged, is read field by field (options.ts); nothing throws.
      migrate: (saved) => readSavedPrefs(saved),
      merge: (saved, current) => ({ ...current, ...readSavedPrefs(saved) }),
    },
  ),
);

/** The List options as the list model takes them; a new object only when one of them changes. */
export function useListOptions(): ListOptions {
  return useInboxPrefs(useShallow((s) => ({ matchMac: s.matchMac, workspace: s.workspace, base: s.base, view: s.view, groupBy: s.groupBy, sort: s.sort, density: s.density, show: s.show })));
}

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
