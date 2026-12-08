import { useSafeAreaFrame } from "react-native-safe-area-context";

import { WIDE_BREAKPOINT } from "@/theme/tokens";

/**
 * True at >= 700 dp wide (unfolded Fold, tablets): inbox and chat side by side.
 *
 * Reads the root view's frame, not the window dimensions: on Android a fold or a window resize
 * without a rotation reaches `useWindowDimensions` only at some later layout pass, seconds late,
 * while the native views have already resized.
 */
export function useIsWide(): boolean {
  return useSafeAreaFrame().width >= WIDE_BREAKPOINT;
}
