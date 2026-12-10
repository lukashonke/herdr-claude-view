import { Redirect, Stack } from "expo-router";

import { ListPaneFrame } from "@/features/shell/ListPane";
import { useMachines } from "@/state/machines";
import { useColors } from "@/theme/appearance";
import { useIsWide } from "@/ui";

// A chat opened straight from a link or a notification has the inbox under it, so back returns
// there instead of leaving the app.
export const unstable_settings = { anchor: "index" };

/**
 * Inbox, chat and screen. Narrow: one stack. Wide (>= 700 dp): the inbox list stays on the left,
 * resizable and collapsible (ListPaneFrame), and the stack fills the right pane.
 */
export default function MainLayout() {
  const active = useMachines((s) => s.active);
  const wide = useIsWide();
  const colors = useColors();
  if (!active) return <Redirect href="/pair" />;
  return (
    <ListPaneFrame>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.screen }, animation: wide ? "fade" : "default" }}>
        {/* One chat and one screen per terminal: opening one that is already in the stack (a
            deep link, a notification) returns to it instead of pushing a copy. */}
        <Stack.Screen name="t/[terminal]/index" dangerouslySingular={terminalId} />
        <Stack.Screen name="t/[terminal]/screen" dangerouslySingular={terminalId} />
      </Stack>
    </ListPaneFrame>
  );
}

const terminalId = (_name: string, params: Record<string, unknown>) =>
  typeof params.terminal === "string" ? params.terminal : undefined;
