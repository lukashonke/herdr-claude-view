// PLACEHOLDER inbox (phase 1b). The inbox agent replaces the body of this file: grouping rules,
// nesting, swipe to mark read, pull to refresh, search. Keep the two exports and their props:
// InboxScreen is the `/` route, InboxPane is the left pane of the wide layout.
import { router, useGlobalSearchParams } from "expo-router";
import { ScrollView, View } from "react-native";

import type { AgentState, AgentSummary } from "@/client/protocol";
import { relativeTime } from "@/lib/time";
import { openAgent, routes } from "@/navigation";
import { useAgents, useConnectionStatus } from "@/state/hooks";
import { useMachines } from "@/state/machines";
import { AppBar, EmptyState, IconButton, Icons, ListRow, Screen, SkeletonRow, StatusDot, Text, useIsWide } from "@/ui";
import { ConnectionBanner } from "../shell/ConnectionBanner";
import { connectionLine } from "../shell/machineLabel";

const GROUPS: { title: string; match: (a: AgentSummary) => boolean }[] = [
  { title: "Needs you", match: (a) => a.state === "blocked" || a.state === "error" },
  { title: "Done", match: (a) => a.state === "done" },
  { title: "Working", match: (a) => a.state === "working" },
  { title: "Idle", match: (a) => a.state === "idle" || a.state === "unknown" },
];

function useBarSubtitle() {
  const active = useMachines((s) => s.active);
  const machines = useMachines((s) => s.machines);
  return connectionLine(active, machines, useConnectionStatus());
}

const settingsButton = <IconButton icon={Icons.Settings} label="Settings" onPress={() => router.push(routes.settings)} />;

/** The `/` route. Narrow: the inbox. Wide: the empty detail pane (the list is the left pane). */
export function InboxScreen() {
  const wide = useIsWide();
  const subtitle = useBarSubtitle();
  if (wide)
    return (
      <Screen bare>
        <EmptyState icon={Icons.MessageSquare} title="Pick an agent" message="Its conversation opens here." />
      </Screen>
    );
  return (
    <Screen title="Agents" subtitle={subtitle} right={settingsButton}>
      <InboxList />
    </Screen>
  );
}

/** The wide layout's left pane. */
export function InboxPane() {
  const subtitle = useBarSubtitle();
  return (
    <View className="flex-1 bg-screen">
      <AppBar title="Agents" subtitle={subtitle} right={settingsButton} />
      <InboxList />
    </View>
  );
}

function InboxList() {
  const { list, received } = useAgents();
  const status = useConnectionStatus();
  const wide = useIsWide();
  const { terminal: selected } = useGlobalSearchParams<{ terminal?: string }>();

  if (!received)
    return (
      <View className="flex-1">
        <ConnectionBanner className="mx-4 mb-2" />
        {status.kind !== "denied" && Array.from({ length: 6 }, (_, i) => <SkeletonRow key={i} />)}
      </View>
    );
  if (list.length === 0)
    return <EmptyState icon={Icons.Inbox} title="No agents running" message="Start Claude Code in a Herdr terminal and it shows up here." />;

  return (
    <ScrollView contentContainerClassName="pb-8">
      <ConnectionBanner className="mx-4 mb-2" />
      {GROUPS.map((g) => {
        const rows = list.filter(g.match);
        if (rows.length === 0) return null;
        return (
          <View key={g.title} className="mt-3">
            <Text variant="label" weight="medium" tone="muted" className="px-4 pb-1">
              {g.title}
            </Text>
            {rows.map((a) => (
              <ListRow
                key={a.terminal}
                title={a.title}
                subtitle={[a.space, a.tab].filter(Boolean).join(" · ") + (a.msg || a.preview ? ` — ${a.msg ?? a.preview}` : "")}
                leading={<StatusDot state={a.state as AgentState} />}
                trailing={<RowEnd agent={a} />}
                selected={wide && selected === a.terminal}
                className={a.parent ? "pl-10" : undefined}
                onPress={() => openAgent(a.terminal, { wide, chat: a.chat })}
              />
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
}

function RowEnd({ agent }: { agent: AgentSummary }) {
  return (
    <View className="items-end gap-1">
      <Text variant="caption" tone="subtle">
        {relativeTime(agent.since)}
      </Text>
      <View className={agent.unread ? "size-2 rounded-full bg-accent" : "size-2"} />
    </View>
  );
}
