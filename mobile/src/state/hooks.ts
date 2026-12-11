// React hooks over the stores. Components use these, not the stores directly.
import { useEffect, useRef } from "react";
import { useStore } from "zustand";

import type { ConnectionStatus } from "@/client/connection";
import type { AgentSummary, Feature, Sidebar } from "@/client/protocol";
import { useConnection } from "./connect";
import { GraceWatch } from "./graceWatch";
import { emptySession, type SessionState } from "./session";
import { agentsStore, connectionStore, holdSession, markMetaStale, sessionsStore, sidebarStore, type AgentsStore } from "./stores";

export function useConnectionStatus(): ConnectionStatus {
  return useStore(connectionStore, (s) => s.status);
}

/** Whether the connected bridge can do `feature` (false before the first hello, and on a bridge
 *  from before 0.4.0). */
export function useFeature(feature: Feature): boolean {
  return useStore(connectionStore, (s) => s.features.includes(feature));
}

export function useAgents(): AgentsStore {
  return useStore(agentsStore);
}

/** Something worked out from the agents list: the caller re-renders only when it changes. */
export function useAgentsSelect<T>(select: (s: AgentsStore) => T): T {
  return useStore(agentsStore, select);
}

export function useSidebar(): Sidebar | null {
  return useStore(sidebarStore, (s) => s.sidebar);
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

/**
 * Keep a terminal's session while the calling screen is mounted, and watch it while `visible`
 * (the screen is focused). A covered screen lets the watch go after a grace period
 * (GraceWatch) and watches again when shown; what the chat already holds stays meanwhile.
 */
export function useWatch(terminal: string | undefined, visible = true, turns?: number) {
  const connection = useConnection();
  const shown = useRef(visible);
  shown.current = visible;
  const grace = useRef<GraceWatch | null>(null);
  useEffect(() => (terminal ? holdSession(terminal) : undefined), [terminal]);
  useEffect(() => {
    if (!connection || !terminal) return;
    const g = new GraceWatch(() => {
      markMetaStale(terminal);
      const release = connection.watch(terminal, turns);
      return () => {
        release();
        markMetaStale(terminal);
      };
    });
    grace.current = g;
    g.setVisible(shown.current);
    return () => {
      g.dispose();
      grace.current = null;
    };
  }, [connection, terminal, turns]);
  useEffect(() => grace.current?.setVisible(visible), [visible]);
}
