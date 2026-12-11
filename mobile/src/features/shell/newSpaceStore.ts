// The New space sheet: whether it is open and where the space's shell opens once it shows up, and
// the folder the last space's folder was in, remembered: the next one usually goes beside it.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { readPlace } from "./newSpace";

export interface NewSpaceTarget {
  /** Opens the new space's terminal where the person asked for it. */
  go(terminal: string): void;
}

interface NewSpaceStore {
  target: NewSpaceTarget | null;
  lastPlace: string | null;
  open(target: NewSpaceTarget): void;
  close(): void;
  setLastPlace(path: string | null): void;
}

export const useNewSpace = create<NewSpaceStore>()(
  persist(
    (set) => ({
      target: null,
      lastPlace: null,
      open: (target) => set({ target }),
      close: () => set({ target: null }),
      setLastPlace: (path) => set({ lastPlace: readPlace(path) }),
    }),
    {
      name: "newSpace.v1",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ lastPlace: s.lastPlace }),
      merge: (saved, current) => ({ ...current, lastPlace: readPlace((saved as { lastPlace?: unknown } | undefined)?.lastPlace) }),
    },
  ),
);
