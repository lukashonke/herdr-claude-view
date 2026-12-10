// The header of an open agent whose space the desktop knows: the space (avatar, name, branch) on
// top and a tab per agent of the space under it. A tab switches the agent in place: the route's
// terminal changes, nothing is pushed, so Back still returns to the list. Each chat keeps its own
// draft and scroll position (chatStore). An agent outside any known space keeps the plain header.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View, type LayoutChangeEvent, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AgentDot } from "@/features/inbox/AgentDot";
import { isShell, priorityLook } from "@/features/inbox/model";
import { useListOptions } from "@/features/inbox/prefs";
import { besideCandidate, spaceTabs, type SpaceTab, type SpaceTabs } from "@/features/inbox/spaceTabs";
import { SpaceAvatar, spaceLabel, SpaceTitle } from "@/features/inbox/SpaceRows";
import { haptic } from "@/lib/haptics";
import type { SpaceInfo } from "@/features/inbox/spaces";
import { useAgents, useFeature, useSidebar } from "@/state/hooks";
import { Icon, IconButton, Icons, STATE_LABEL, Text } from "@/ui";
import { PaneLead, useSecondShown } from "./paneLead";
import { useNewTerminal } from "./newTerminalStore";
import { openBeside, useCanOpenBeside, usePane } from "./pane";

/** The open agent's space and its tabs, or null for the plain header. Follows live changes. */
export function useSpaceTabs(terminal: string): SpaceTabs | null {
  const { list } = useAgents();
  const sidebar = useSidebar();
  return useMemo(() => spaceTabs(list, sidebar, terminal), [list, sidebar, terminal]);
}

/** The agent the split button opens beside `terminal`: the space's most urgent other agent, while
 *  this is the first pane, two panes fit and the second isn't open. */
function useSplitTarget(terminal: string) {
  const pane = usePane().pane;
  const can = useCanOpenBeside();
  const open = useSecondShown();
  const { list } = useAgents();
  const sidebar = useSidebar();
  return useMemo(() => (pane === "first" && can && !open ? besideCandidate(list, sidebar, terminal) : null), [pane, can, open, list, sidebar, terminal]);
}

/** Longest a tab's title gets before it is cut with an ellipsis. */
const TAB_MAX = 240;

export function SpaceBar({ terminal, space, right, elevated }: { terminal: string; space: SpaceTabs; right?: ReactNode; elevated?: boolean }) {
  const insets = useSafeAreaInsets();
  const { matchMac, show } = useListOptions();
  const look = priorityLook(space.space, matchMac);
  const split = useSplitTarget(terminal);
  return (
    <View style={{ paddingTop: insets.top }} className="bg-screen">
      <View className="h-14 flex-row items-center gap-1 pl-1 pr-1">
        <PaneLead terminal={terminal} />
        <View accessible accessibilityRole="header" accessibilityLabel={spaceLabel(space.space, show.git)} className="min-w-0 flex-1 flex-row items-center pl-1" style={{ opacity: look.dim ? 0.5 : 1 }}>
          <View style={{ marginRight: 10 }}>
            <SpaceAvatar space={space.space} size={28} outlined={look.outlined} />
          </View>
          <SpaceTitle space={space.space} look={look} git={show.git} variant="headline" />
        </View>
        {(split || right) && (
          <View className="flex-row items-center">
            {split && <IconButton icon={Icons.Columns2} label={`Open ${split.title} beside`} tone="fg-muted" onPress={() => openBeside(split.terminal)} />}
            {right}
          </View>
        )}
      </View>
      <TabStrip terminal={terminal} space={space.space} tabs={space.tabs} />
      {/* The hairline under the bar: always there (the tabs need a floor), stronger once the
          content scrolls under it. */}
      <View className={elevated ? "h-px bg-border-strong" : "h-px bg-border"} />
    </View>
  );
}

function TabStrip({ terminal, space, tabs }: { terminal: string; space: SpaceInfo; tabs: SpaceTab[] }) {
  const pane = usePane();
  // A new terminal opens in this pane, in place of the open tab, as a tab switch does.
  const canStart = useFeature("terminals") && space.known;
  const newTerminal = () => useNewTerminal.getState().open({ space, go: (t) => pane.openTab(terminal, t) });
  const canBeside = useCanOpenBeside();
  const scroll = useRef<ScrollViewInstance>(null);
  const spots = useRef(new Map<string, { x: number; width: number }>());
  const [view, setView] = useState({ width: 0, x: 0 });

  // Keep the open tab in view: on opening, on switching, and when tabs come and go around it.
  const bringIntoView = (animated: boolean) => {
    const spot = spots.current.get(terminal);
    if (!spot || view.width === 0) return;
    const margin = 32;
    if (spot.x - margin < view.x) scroll.current?.scrollTo({ x: Math.max(0, spot.x - margin), animated });
    else if (spot.x + spot.width + margin > view.x + view.width) scroll.current?.scrollTo({ x: spot.x + spot.width + margin - view.width, animated });
  };
  const layoutDone = useRef(false);
  useEffect(() => {
    bringIntoView(layoutDone.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal, view.width, tabs.length]);

  const onTabLayout = (t: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    spots.current.set(t, { x, width });
    if (t === terminal) {
      bringIntoView(layoutDone.current);
      layoutDone.current = true;
    }
  };

  const pick = (tab: SpaceTab) => {
    const target = tab.agent.terminal;
    if (target === terminal) return;
    haptic("select");
    pane.openTab(terminal, target);
  };
  // A long press on another tab of the first pane opens that agent beside it.
  const beside = canBeside && pane.pane === "first" ? (tab: SpaceTab) => tab.agent.terminal !== terminal && (haptic("select"), openBeside(tab.agent.terminal)) : null;

  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      onLayout={(e) => setView((v) => ({ ...v, width: e.nativeEvent.layout.width }))}
      onScroll={(e) => setView((v) => ({ ...v, x: e.nativeEvent.contentOffset.x }))}
      scrollEventThrottle={64}
      contentContainerStyle={{ paddingHorizontal: 8 }}
      // Tabs cut at an edge fade out: more tabs that way, and two panes' strips side by side
      // don't run into each other.
      fadingEdgeLength={32}
    >
      {tabs.map((tab) => (
        <Tab
          key={tab.agent.terminal}
          tab={tab}
          open={tab.agent.terminal === terminal}
          onPress={() => pick(tab)}
          onBeside={beside && tab.agent.terminal !== terminal ? () => beside(tab) : undefined}
          onLayout={onTabLayout(tab.agent.terminal)}
        />
      ))}
      {canStart && (
        <View className="h-11 justify-center">
          <IconButton icon={Icons.Plus} size={18} label={`New terminal in ${space.name}`} tone="fg-muted" onPress={newTerminal} />
        </View>
      )}
    </ScrollView>
  );
}

function Tab({ tab, open, onPress, onBeside, onLayout }: { tab: SpaceTab; open: boolean; onPress: () => void; onBeside?: () => void; onLayout: (e: LayoutChangeEvent) => void }) {
  const a = tab.agent;
  const label = [tab.helper ? "Helper" : null, a.title, isShell(a) ? "terminal, no agent running" : STATE_LABEL[a.state], a.unread && !open ? "unread" : null].filter(Boolean).join(", ");
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: open }}
      accessibilityActions={onBeside ? [{ name: "longpress", label: "Open beside" }] : undefined}
      onAccessibilityAction={onBeside && ((e) => e.nativeEvent.actionName === "longpress" && onBeside())}
      onPress={onPress}
      onLongPress={onBeside}
      onLayout={onLayout}
      className="h-11 flex-row items-center gap-1.5 rounded-t-md px-3 active:bg-surface-2"
    >
      {tab.helper && <Icon icon={Icons.CornerDownRight} size={13} tone="fg-subtle" />}
      <AgentDot agent={a} size={7} />
      <Text variant="label" weight={open ? "semibold" : "medium"} tone={open ? "default" : "muted"} numberOfLines={1} style={{ maxWidth: TAB_MAX }}>
        {a.title}
      </Text>
      {a.unread && !open && <View className="size-1.5 rounded-full bg-accent" />}
      {open && <View className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-accent" />}
    </Pressable>
  );
}
