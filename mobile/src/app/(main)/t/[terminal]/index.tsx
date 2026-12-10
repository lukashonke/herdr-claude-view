import { useLocalSearchParams } from "expo-router";

import { ChatScreen } from "@/features/chat/ChatScreen";

export default function ChatRoute() {
  const { terminal } = useLocalSearchParams<{ terminal: string }>();
  // Keyed: a space's tab switches the terminal of this route in place, and nothing one agent's
  // page remembers (marked read, a refused mark) may carry over to the next.
  return <ChatScreen key={terminal} terminal={terminal} />;
}
