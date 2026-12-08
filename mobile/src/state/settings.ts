// Device-local preferences, persisted in AsyncStorage (nothing secret here).
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { TextSize } from "@/theme/tokens";

export type ThemeMode = "system" | "light" | "dark";

export interface Settings {
  theme: ThemeMode;
  textSize: TextSize;
  haptics: boolean;
  set(patch: Partial<Omit<Settings, "set">>): void;
}

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      theme: "system",
      textSize: "default",
      haptics: true,
      set: (patch) => set(patch),
    }),
    {
      name: "settings.v1",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ theme, textSize, haptics }) => ({ theme, textSize, haptics }),
    },
  ),
);
