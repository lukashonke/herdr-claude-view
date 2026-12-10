// Mark an agent read from the phone: at once in the list, then on the bridge (herdr's "seen"
// label, shared with the desktop). Shown unread again when the bridge keeps it unread.
import type { AgentSummary } from "@/client/protocol";
import { getConnection } from "@/state/connect";
import { agentsStore, patchAgent } from "@/state/stores";

export function markRead(a: Pick<AgentSummary, "terminal" | "unread">) {
  if (!a.unread) return;
  patchAgent(a.terminal, { unread: false });
  // The bridge can keep it unread (writes not allowed, an error): show it unread again.
  const undo = () => {
    if (agentsStore.getState().byTerminal[a.terminal]?.unread === false) patchAgent(a.terminal, { unread: true });
  };
  getConnection()
    ?.seen(a.terminal)
    .then((r) => r.ok || undo(), undo);
}
