// The sheet that renames or closes a space or a tab on the computer: what it is open for.
import { create } from "zustand";

import type { SpaceInfo } from "@/features/inbox/spaces";

export type ManageMode = "menu" | "rename" | "close";

export type ManageTarget =
  | { kind: "space"; space: SpaceInfo; mode?: ManageMode; /** Offered first in the menu. */ newTerminal?: () => void }
  | { kind: "tab"; terminal: string; mode?: ManageMode; /** Offered first in the menu. */ beside?: () => void };

interface ManageStore {
  target: ManageTarget | null;
  open(target: ManageTarget): void;
  close(): void;
}

export const useManage = create<ManageStore>()((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}));
