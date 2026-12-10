import { View } from "react-native";

import type { AgentSummary } from "@/client/protocol";
import { Icon, Icons, StatusDot } from "@/ui";
import { isShell } from "./model";

/**
 * The mark before an agent in rows and tabs: its state dot, or for a terminal that runs no agent
 * (a shell started from the phone) a small terminal glyph in the dot's place, with no label. The
 * glyph is centered on the dot's box, so titles line up either way.
 */
export function AgentDot({ agent, size }: { agent: Pick<AgentSummary, "state" | "program">; size: number }) {
  if (!isShell(agent)) return <StatusDot state={agent.state} size={size} />;
  const glyph = Math.round(size * 1.7);
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Icon icon={Icons.Terminal} size={glyph} tone="fg-subtle" />
    </View>
  );
}
