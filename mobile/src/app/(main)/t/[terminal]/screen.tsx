import { useLocalSearchParams } from "expo-router";

import { TerminalScreen } from "@/features/screen/TerminalScreen";

export default function ScreenRoute() {
  const { terminal } = useLocalSearchParams<{ terminal: string }>();
  return <TerminalScreen terminal={terminal} />;
}
