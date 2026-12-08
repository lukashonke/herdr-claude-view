import { useWindowDimensions } from "react-native";

import { WIDE_BREAKPOINT } from "@/theme/tokens";

/** True at >= 700 dp wide (unfolded Fold, tablets): inbox and chat side by side. */
export function useIsWide(): boolean {
  return useWindowDimensions().width >= WIDE_BREAKPOINT;
}
