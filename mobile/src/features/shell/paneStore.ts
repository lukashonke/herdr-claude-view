// The second pane of the wide layout: which agent it shows, whether it shows that agent's screen,
// the line between the panes, and the first pane's agent beside it (so a restart can bring both
// back). Saved across launches; the rules are in panes.ts.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { readSavedPanes, type Beside, type SavedPanes } from "./panes";

interface PaneStore extends SavedPanes {
  setSecond(second: Beside | null): void;
  /** The second pane shows its agent's screen (true) or chat (false). */
  setSecondScreen(screen: boolean): void;
  setSplit(split: number | null): void;
  /** The first pane's agent, kept while the second pane is open. */
  setFirst(first: string | null): void;
}

export const usePanes = create<PaneStore>()(
  persist(
    (set, get) => ({
      ...readSavedPanes({}),
      setSecond: (second) => set({ second }),
      setSecondScreen: (screen) => {
        const { second } = get();
        if (second && second.screen !== screen) set({ second: { ...second, screen } });
      },
      setSplit: (split) => set({ split }),
      setFirst: (first) => set({ first }),
    }),
    {
      name: "panes.v1",
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ first, second, split }): SavedPanes => ({ first, second, split }),
      migrate: (saved) => readSavedPanes(saved),
      merge: (saved, current) => ({ ...current, ...readSavedPanes(saved) }),
    },
  ),
);
