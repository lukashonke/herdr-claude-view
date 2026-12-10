// The header of an open agent whose space the desktop knows: the space (avatar, name, branch) on
// top and a tab per agent of the space under it. A tab switches the agent in place: the route's
// terminal changes, nothing is pushed, so Back still returns to the list. Each chat keeps its own
// draft and scroll position (chatStore). An agent outside any known space keeps the plain header.
import { useNavigation, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View, type LayoutChangeEvent, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { priorityLook } from "@/features/inbox/model";
import { useListOptions } from "@/features/inbox/prefs";
import { spaceTabs, type SpaceTab, type SpaceTabs } from "@/features/inbox/spaceTabs";
import { SpaceAvatar, spaceLabel, SpaceTitle } from "@/features/inbox/SpaceRows";
import { haptic } from "@/lib/haptics";
import { useAgents, useSidebar } from "@/state/hooks";
import { Icon, Icons, STATE_LABEL, StatusDot, Text } from "@/ui";
import { switchingTab } from "@/features/chat/chatStore";
import { PaneLead } from "./ListPane";
import { pagesAbove } from "./stack";

/** The open agent's space and its tabs, or null for the plain header. Follows live changes. */
export function useSpaceTabs(terminal: string): SpaceTabs | null {
  const { list } = useAgents();
  const sidebar = useSidebar();
  return useMemo(() => spaceTabs(list, sidebar, terminal), [list, sidebar, terminal]);
}

/** Longest a tab's title gets before it is cut with an ellipsis. */
const TAB_MAX = 240;

export function SpaceBar({ terminal, space, right, elevated }: { terminal: string; space: SpaceTabs; right?: ReactNode; elevated?: boolean }) {
  const insets = useSafeAreaInsets();
  const { matchMac, show } = useListOptions();
  const look = priorityLook(space.space, matchMac);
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
        {right && <View className="flex-row items-center">{right}</View>}
      </View>
      <TabStrip terminal={terminal} tabs={space.tabs} />
      {/* The hairline under the bar: always there (the tabs need a floor), stronger once the
          content scrolls under it. */}
      <View className={elevated ? "h-px bg-border-strong" : "h-px bg-border"} />
    </View>
  );
}

function TabStrip({ terminal, tabs }: { terminal: string; tabs: SpaceTab[] }) {
  const router = useRouter();
  const navigation = useNavigation();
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
    // The agent's page is already lower in the stack (this page was opened over it): go back to
    // it rather than show the same agent twice.
    const stack = navigation.getState();
    const above = stack ? pagesAbove(stack.routes, stack.index, target) : null;
    if (above) return router.dismiss(above);
    switchingTab(target);
    router.setParams({ terminal: target });
  };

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
    >
      {tabs.map((tab) => (
        <Tab key={tab.agent.terminal} tab={tab} open={tab.agent.terminal === terminal} onPress={() => pick(tab)} onLayout={onTabLayout(tab.agent.terminal)} />
      ))}
    </ScrollView>
  );
}

function Tab({ tab, open, onPress, onLayout }: { tab: SpaceTab; open: boolean; onPress: () => void; onLayout: (e: LayoutChangeEvent) => void }) {
  const a = tab.agent;
  const label = [tab.helper ? "Helper" : null, a.title, STATE_LABEL[a.state], a.unread && !open ? "unread" : null].filter(Boolean).join(", ");
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: open }}
      onPress={onPress}
      onLayout={onLayout}
      className="h-11 flex-row items-center gap-1.5 rounded-t-md px-3 active:bg-surface-2"
    >
      {tab.helper && <Icon icon={Icons.CornerDownRight} size={13} tone="fg-subtle" />}
      <StatusDot state={a.state} size={7} />
      <Text variant="label" weight={open ? "semibold" : "medium"} tone={open ? "default" : "muted"} numberOfLines={1} style={{ maxWidth: TAB_MAX }}>
        {a.title}
      </Text>
      {a.unread && !open && <View className="size-1.5 rounded-full bg-accent" />}
      {open && <View className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-accent" />}
    </Pressable>
  );
}
