import { Redirect, useLocalSearchParams } from "expo-router";

import { TerminalScreen } from "@/features/screen/TerminalScreen";
import { routes } from "@/navigation";
import { useAgent } from "@/state/hooks";

export default function ScreenRoute() {
  const { terminal } = useLocalSearchParams<{ terminal: string }>();
  const agent = useAgent(terminal);
  // An agent without a chat has its screen as its own page, under its space's tabs: a link to
  // its screen lands there too, so every way in looks the same.
  if (agent?.chat === false) return <Redirect href={routes.chat(terminal)} />;
  return <TerminalScreen terminal={terminal} />;
}
