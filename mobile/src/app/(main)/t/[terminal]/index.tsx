import { useLocalSearchParams } from "expo-router";

import { ChatScreen } from "@/features/chat/ChatScreen";

export default function ChatRoute() {
  const { terminal } = useLocalSearchParams<{ terminal: string }>();
  return <ChatScreen terminal={terminal} />;
}
