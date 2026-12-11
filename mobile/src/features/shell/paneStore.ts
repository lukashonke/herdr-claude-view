// The second pane of the wide layout: which agent it shows, whether it shows that agent's screen,
// the line between the panes, and the first pane's agent beside it with what both agents were and
// on which computer (so a restart can bring both back, and only those). Saved across launches;
// the rules are in panes.ts.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { readSavedPanes, sameMark, type Beside, type PaneMark, type SavedPanes } from "./panes";

interface PaneStore extends SavedPanes {
  /**
   * The second pane may show without checking: the person opened it, or it was checked since the
   * app started, unfolded or changed computer (checkRemembered). Not saved: a remembered second
   * pane is checked before it shows again.
   */
  checked: boolean;
  /** Open (checked: the person chose it) or close the second pane. */
  setSecond(second: Beside | null): void;
  setChecked(checked: boolean): void;
  /** What the two agents on screen are, and where: kept current while both show. */
  remember(computer: string | null, first: PaneMark, second: PaneMark): void;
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
      checked: false,
      setSecond: (second) => set({ second, checked: second !== null }),
      setChecked: (checked) => set({ checked }),
      remember: (computer, first, second) => {
        const s = get();
        if (s.computer === computer && s.first === first.terminal && sameMark(s.firstMark, first) && sameMark(s.secondMark, second)) return;
        set({ computer, first: first.terminal, firstMark: first, secondMark: second });
      },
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
      partialize: ({ first, second, split, computer, firstMark, secondMark }): SavedPanes => ({ first, second, split, computer, firstMark, secondMark }),
      migrate: (saved) => readSavedPanes(saved),
      merge: (saved, current) => ({ ...current, ...readSavedPanes(saved) }),
    },
  ),
);
