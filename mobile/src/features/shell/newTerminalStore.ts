// The New terminal sheet: which space it is open for and where the terminal opens once it shows
// up (the pane the "+" was in, or the first pane from the list), and the last Run line, remembered.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { SpaceInfo } from "@/features/inbox/spaces";
import { readRun } from "./newTerminal";

export interface NewTerminalTarget {
  space: SpaceInfo;
  /** Opens the new terminal where the person asked for it. */
  go(terminal: string): void;
}

interface NewTerminalStore {
  target: NewTerminalTarget | null;
  lastRun: string;
  open(target: NewTerminalTarget): void;
  close(): void;
  setLastRun(run: string): void;
}

export const useNewTerminal = create<NewTerminalStore>()(
  persist(
    (set) => ({
      target: null,
      lastRun: "",
      open: (target) => set({ target }),
      close: () => set({ target: null }),
      setLastRun: (run) => set({ lastRun: readRun(run) }),
    }),
    {
      name: "newTerminal.v1",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ lastRun: s.lastRun }),
      merge: (saved, current) => ({ ...current, lastRun: readRun((saved as { lastRun?: unknown } | undefined)?.lastRun) }),
    },
  ),
);
