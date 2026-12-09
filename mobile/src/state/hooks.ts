// React hooks over the stores. Components use these, not the stores directly.
import { useEffect } from "react";
import { useStore } from "zustand";

import type { ConnectionStatus } from "@/client/connection";
import type { AgentSummary } from "@/client/protocol";
import { useConnection } from "./connect";
import { emptySession, type SessionState } from "./session";
import { agentsStore, connectionStore, sessionsStore, type AgentsStore } from "./stores";

export function useConnectionStatus(): ConnectionStatus {
  return useStore(connectionStore, (s) => s.status);
}

export function useAgents(): AgentsStore {
  return useStore(agentsStore);
}

export function useAgent(terminal: string): AgentSummary | undefined {
  return useStore(agentsStore, (s) => s.byTerminal[terminal]);
}

/** True once the inbox has arrived and this terminal is not in it: it ended or was removed. */
export function useAgentGone(terminal: string): boolean {
  return useStore(agentsStore, (s) => s.received && !s.byTerminal[terminal]);
}

export function useSession(terminal: string): SessionState {
  return useStore(sessionsStore, (s) => s.byTerminal[terminal] ?? emptySession);
}

/** Watch a terminal's session while the calling screen is mounted. */
export function useWatch(terminal: string | undefined, turns?: number) {
  const connection = useConnection();
  useEffect(() => {
    if (!connection || !terminal) return;
    return connection.watch(terminal, turns);
  }, [connection, terminal, turns]);
}
