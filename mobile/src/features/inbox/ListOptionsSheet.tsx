// The List options sheet (the sliders button in the inbox header): follow the Mac's sidebar or
// not, which workspace, agents or only spaces, how to group, sort and space the rows, and what to
// show. The spaces view has no agent rows, so the settings that shape those step aside in it. Saved on the
// phone (prefs.ts).
import type { ReactNode } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSidebar } from "@/state/hooks";
import { useTypeScale } from "@/theme/appearance";
import { Segmented, Sheet, Switch, Text } from "@/ui";
import type { Density, GroupBy, ListView, ShowOptions, SortBy } from "./options";
import { useInboxPrefs } from "./prefs";
import { hasWorkspaces, shownWorkspace, WORKSPACE_LABEL, type WorkspaceChoice } from "./spaces";

const WORKSPACES = (["default", "personal", "both"] as const).map((value) => ({ value, label: WORKSPACE_LABEL[value] }));
const VIEWS: { value: ListView; label: string }[] = [
  { value: "agents", label: "Agents" },
  { value: "spaces", label: "Spaces" },
];
const GROUPS: { value: GroupBy; label: string }[] = [
  { value: "space", label: "Space" },
  { value: "state", label: "State" },
  { value: "none", label: "None" },
];
const SORTS: { value: SortBy; label: string }[] = [
  { value: "priority", label: "Priority" },
  { value: "recent", label: "Recent" },
];
const DENSITIES: { value: Density; label: string }[] = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];

/** What the sort means in this view, short enough for one line (model.ts has the full rule). */
function sortHint(sort: SortBy, groupBy: GroupBy, matchMac: boolean): string {
  if (sort === "recent") return "Pinned, then newest";
  if (groupBy === "state") return matchMac ? "Pinned, then space priority, then newest" : "Pinned, then newest";
  if (groupBy === "none" && matchMac) return "Pinned, needs you, space priority, newest";
  return "Pinned, then needs you, then newest";
}

export function ListOptionsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const sidebar = useSidebar();
  const p = useInboxPrefs();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const type = useTypeScale();
  // The labels column grows with the text size, so "Workspace" stays on one line.
  const labelWidth = Math.round(84 * (type.body.size / 15));
  const shown = shownWorkspace(sidebar, p);
  const spaces = p.view === "spaces";
  const show = (key: keyof ShowOptions, title: string, subtitle?: string) => (
    <SwitchRow key={key} title={title} subtitle={subtitle} value={p.show[key]} onChange={(v) => p.setShow(key, v)} />
  );

  return (
    <Sheet open={open} onClose={onClose}>
      <View className="min-h-12 flex-row items-center">
        <Text variant="headline" className="flex-1" accessibilityRole="header">
          List options
        </Text>
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8} className="min-h-11 justify-center px-1 active:opacity-70">
          <Text weight="medium" tone="accent">
            Done
          </Text>
        </Pressable>
      </View>
      <ScrollView style={{ maxHeight: height - insets.top - insets.bottom - 140 }} contentContainerClassName="pb-2" showsVerticalScrollIndicator={false}>
        <View className="mb-2 rounded-[14px] bg-surface-2 px-3.5 py-1">
          <SwitchRow
            title="Match my Mac's sidebar"
            subtitle={sidebar ? "Order, priority and workspace from Herdr" : "Herdr on this computer hasn't shared its sidebar"}
            value={p.matchMac}
            onChange={(v) => p.setMatchMac(sidebar, v)}
          />
        </View>
        {hasWorkspaces(sidebar) && (
          <SegmentRow label="Workspace" width={labelWidth}>
            <Segmented<WorkspaceChoice> accessibilityLabel="Workspace" options={WORKSPACES} value={shown} onChange={(w) => p.pickWorkspace(sidebar, w)} />
          </SegmentRow>
        )}
        <SegmentRow label="View" width={labelWidth} hint={spaces ? "A row per space; tap one for its agents" : undefined}>
          <Segmented accessibilityLabel="View" options={VIEWS} value={p.view} onChange={(v) => p.setOption("view", v)} />
        </SegmentRow>
        {!spaces && (
          <>
            <SegmentRow label="Group by" width={labelWidth}>
              <Segmented accessibilityLabel="Group by" options={GROUPS} value={p.groupBy} onChange={(v) => p.setOption("groupBy", v)} />
            </SegmentRow>
            <SegmentRow label="Sort" width={labelWidth} hint={sortHint(p.sort, p.groupBy, p.matchMac)}>
              <Segmented accessibilityLabel="Sort" options={SORTS} value={p.sort} onChange={(v) => p.setOption("sort", v)} />
            </SegmentRow>
          </>
        )}
        <SegmentRow label="Density" width={labelWidth}>
          <Segmented accessibilityLabel="Density" options={DENSITIES} value={p.density} onChange={(v) => p.setOption("density", v)} />
        </SegmentRow>
        <View className="my-2 h-px bg-separator" />
        {show("avatars", "Space color avatars")}
        {show("git", "Branch and ahead/behind")}
        {!spaces && show("preview", "Last reply preview")}
        {!spaces && show("helpers", "Helpers under their parent")}
        {spaces ? show("idle", "Idle spaces", "Spaces where no agent is busy or unread") : show("idle", "Idle agents")}
        {show("lowPriority", "Low-priority spaces", p.matchMac ? "Shown dimmed, where the Mac has them" : undefined)}
        {show("hibernated", "Hibernated spaces", "A row at the end of the list")}
        {show("chips", "Filter chips", "All, Needs you and Unread above the list")}
      </ScrollView>
    </Sheet>
  );
}

function SegmentRow({ label, width, hint, children }: { label: string; width: number; hint?: string; children: ReactNode }) {
  return (
    <View>
      <View className="min-h-[52px] flex-row items-center gap-3">
        <Text style={{ width }} numberOfLines={1}>
          {label}
        </Text>
        <View className="flex-1">{children}</View>
      </View>
      {!!hint && (
        <Text variant="caption" tone="subtle" className="-mt-1 mb-1.5" style={{ marginLeft: width + 12 + 12 }}>
          {hint}
        </Text>
      )}
    </View>
  );
}

function SwitchRow({ title, subtitle, value, onChange }: { title: string; subtitle?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View className={subtitle ? "min-h-[46px] flex-row items-center gap-3 py-2" : "min-h-[46px] flex-row items-center gap-3 py-1"}>
      <View className="min-w-0 flex-1">
        <Text>{title}</Text>
        {!!subtitle && (
          <Text variant="label" tone="muted">
            {subtitle}
          </Text>
        )}
      </View>
      <Switch label={title} value={value} onChange={onChange} />
    </View>
  );
}
