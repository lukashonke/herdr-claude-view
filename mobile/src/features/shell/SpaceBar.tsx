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
import { besideCandidate, sameEdges, spaceTabs, stripEdges, StripSettler, type SpaceTab, type SpaceTabs, type StripEdges } from "@/features/inbox/spaceTabs";
import { SpaceAvatar, spaceLabel, SpaceTitle } from "@/features/inbox/SpaceRows";
import { withAlpha } from "@/lib/color";
import { haptic } from "@/lib/haptics";
import type { SpaceInfo } from "@/features/inbox/spaces";
import { useAgents, useFeature, useSidebar } from "@/state/hooks";
import { useColors } from "@/theme/appearance";
import { Icon, IconButton, Icons, STATE_LABEL, Text } from "@/ui";
import { PaneLead, useSecondShown } from "./paneLead";
import { useManage } from "./manageStore";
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

/** Space before the first tab and after the last. */
const STRIP_PAD = 8;
/** How far in from a cut edge of the tab strip the tabs fade out. */
const FADE = 48;

/** Most room changes in a row before the strip stops checking until something else changes. */
const MAX_ROOM_CHANGES = 3;

/** How wide the soft edge is that shows the strip is scrolled past its first tab. */
const EDGE_HINT = 10;

/** Longest a tab's title gets before it is cut with an ellipsis. */
const TAB_MAX = 240;

export function SpaceBar({ terminal, space, right, elevated }: { terminal: string; space: SpaceTabs; right?: ReactNode; elevated?: boolean }) {
  const insets = useSafeAreaInsets();
  const { matchMac, show } = useListOptions();
  const look = priorityLook(space.space, matchMac);
  const split = useSplitTarget(terminal);
  const canManage = useFeature("manage") && space.space.known;
  const menu = canManage
    ? () => {
        haptic("select");
        useManage.getState().open({ kind: "space", space: space.space });
      }
    : undefined;
  return (
    <View style={{ paddingTop: insets.top }} className="bg-screen">
      <View className="h-14 flex-row items-center gap-1 pl-1 pr-1">
        <PaneLead terminal={terminal} />
        <Pressable
          accessible
          accessibilityRole={menu ? "button" : "header"}
          accessibilityLabel={spaceLabel(space.space, show.git)}
          accessibilityHint={menu ? "Opens the space's actions" : undefined}
          disabled={!menu}
          onPress={menu}
          className="min-h-11 min-w-0 flex-1 flex-row items-center rounded-md pl-1 active:bg-surface-2"
          style={{ opacity: look.dim ? 0.5 : 1 }}
        >
          <View style={{ marginRight: 10 }}>
            <SpaceAvatar space={space.space} size={28} outlined={look.outlined} />
          </View>
          <SpaceTitle space={space.space} look={look} git={show.git} variant="headline" />
          {menu && (
            <View className="pl-1">
              <Icon icon={Icons.ChevronDown} size={16} tone="fg-subtle" />
            </View>
          )}
        </Pressable>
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
  // A long press on a tab: its menu (open beside, rename, close) where the bridge can rename and
  // close, else opening beside alone as before.
  const canManage = useFeature("manage");
  const tabMenu = (tab: SpaceTab) => {
    haptic("select");
    const other = tab.agent.terminal !== terminal;
    useManage.getState().open({ kind: "tab", terminal: tab.agent.terminal, beside: canBeside && pane.pane === "first" && other ? () => openBeside(tab.agent.terminal) : undefined });
  };
  const canBeside = useCanOpenBeside();
  const scroll = useRef<ScrollViewInstance>(null);
  const spots = useRef(new Map<string, { x: number; width: number }>());
  // The scroll offset, strip width and content width, kept in refs so that scrolling doesn't
  // render; the strip renders when its width or what its edges show changes.
  const x = useRef(0);
  const widthNow = useRef(0);
  const contentWidth = useRef(0);
  const [width, setWidth] = useState(0);
  const [edges, setEdges] = useState<StripEdges>({ cutStart: false, moreStart: false, cutEnd: false });
  const syncEdges = () => {
    const next = stripEdges(x.current, widthNow.current, contentWidth.current, [...spots.current.values()], STRIP_PAD);
    setEdges((cur) => (sameEdges(cur, next) ? cur : next));
  };
  // Empty space after the last tab, so the strip can scroll to a tab start near its end.
  const [room, setRoom] = useState(0);
  // Set while the strip grows its room: whether the scroll that waits for it animates.
  const pending = useRef<boolean | null>(null);
  // The checks over time, with the hard stop on room changes in a row (MAX_ROOM_CHANGES).
  const [settler] = useState(() => new StripSettler(MAX_ROOM_CHANGES));

  // Keep the open tab in view: on opening, on switching, and when tabs come and go around it. The
  // strip stops where a tab starts, so its left edge never shows half a tab (next to another
  // pane, that half would read as the end of the neighbour's strip).
  const bringIntoView = (animated: boolean, resync = false) => {
    const spot = spots.current.get(terminal);
    if (!spot || width === 0) return;
    const step = settler.check(spot, [...spots.current.values()], { x: x.current, width }, room, STRIP_PAD, `${terminal}|${tabs.length}|${width}`);
    if (step.kind === "held") return;
    if (step.kind === "room") {
      // The strip grows first when it needs room after the last tab; it scrolls once it has grown
      // (the content-size change checks again).
      pending.current = animated;
      setRoom(step.room);
      return;
    }
    if (step.kind === "scroll") scroll.current?.scrollTo({ x: step.x, animated });
    // A new width can move the strip without a scroll event (a density change keeps the offset
    // in pixels, so it changes in dp): scrolling to the offset we know puts both back in step.
    else if (resync) scroll.current?.scrollTo({ x: x.current, animated: false });
  };
  const bringLatest = useRef(bringIntoView);
  bringLatest.current = bringIntoView;
  const layoutDone = useRef(false);
  useEffect(() => {
    bringIntoView(layoutDone.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal, tabs.length]);
  useEffect(() => {
    bringIntoView(layoutDone.current, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);

  const onTabLayout = (t: string) => (e: LayoutChangeEvent) => {
    spots.current.set(t, { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width });
    syncEdges();
    if (t === terminal) {
      bringIntoView(layoutDone.current);
      layoutDone.current = true;
    }
  };

  const colors = useColors();

  const pick = (tab: SpaceTab) => {
    const target = tab.agent.terminal;
    if (target === terminal) return;
    haptic("select");
    pane.openTab(terminal, target);
  };
  // A long press on another tab of the first pane opens that agent beside it.
  const beside = canBeside && pane.pane === "first" ? (tab: SpaceTab) => tab.agent.terminal !== terminal && (haptic("select"), openBeside(tab.agent.terminal)) : null;

  return (
    <View className="flex-row">
      <ScrollView
        ref={scroll}
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        onLayout={(e) => {
          widthNow.current = e.nativeEvent.layout.width;
          setWidth(widthNow.current);
          syncEdges();
        }}
        onScroll={(e) => {
          x.current = e.nativeEvent.contentOffset.x;
          syncEdges();
        }}
        // Every scroll event: Android drops a throttled one without sending the last offset later,
        // and a stale offset leaves the open tab out of view and the edges wrong (seen when a
        // layout moved the strip right after a scroll).
        scrollEventThrottle={16}
        className="flex-1"
        contentContainerStyle={{ paddingLeft: STRIP_PAD, paddingRight: STRIP_PAD + room }}
        onContentSizeChange={(w) => {
          contentWidth.current = w;
          syncEdges();
          const animated = pending.current ?? layoutDone.current;
          pending.current = null;
          // Whenever the tabs change size, check the open tab again from the latest state: a
          // scroll asked for before the native strip had grown stopped at its old end (a tab
          // that arrives last, as after a reconnect, would stay under the "+"). A frame later,
          // because this event comes before the native strip has grown.
          requestAnimationFrame(() => bringLatest.current(animated));
        }}
        // A tab cut at an edge fades out to nothing: more tabs that way, and two panes' strips side
        // by side never run into each other. Only an edge that cuts a tab fades (Android draws a
        // set fade at full strength however the strip is scrolled).
        fadingEdgeLength={{ start: edges.cutStart ? FADE : 0, end: edges.cutEnd ? FADE : 0 }}
      >
        {tabs.map((tab) => (
          <Tab
            key={tab.agent.terminal}
            tab={tab}
            open={tab.agent.terminal === terminal}
            onPress={() => pick(tab)}
            onBeside={beside && tab.agent.terminal !== terminal ? () => beside(tab) : undefined}
            onMenu={canManage ? () => tabMenu(tab) : undefined}
            onLayout={onTabLayout(tab.agent.terminal)}
          />
        ))}
      </ScrollView>
      {/* Scrolled past the first tab with no tab cut: a soft shadow at the left edge says there
          are more tabs that way, quiet enough not to read as a control or as a pane line. */}
      {edges.moreStart && (
        <View
          pointerEvents="none"
          style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: EDGE_HINT, backgroundImage: `radial-gradient(ellipse farthest-side at 0% 50%, ${colors["border-strong"]} 0%, ${withAlpha(colors["border-strong"], 0)} 100%)` }}
        />
      )}
      {/* Pinned at the right end, always reachable; the tabs fade out under its edge. */}
      {canStart && <IconButton icon={Icons.Plus} size={18} label={`New terminal in ${space.name}`} tone="fg-muted" onPress={newTerminal} />}
    </View>
  );
}

function Tab({ tab, open, onPress, onBeside, onMenu, onLayout }: { tab: SpaceTab; open: boolean; onPress: () => void; onBeside?: () => void; onMenu?: () => void; onLayout: (e: LayoutChangeEvent) => void }) {
  const held = onMenu ?? onBeside;
  const a = tab.agent;
  const label = [tab.helper ? "Helper" : null, a.title, isShell(a) ? "terminal, no agent running" : STATE_LABEL[a.state], a.unread && !open ? "unread" : null].filter(Boolean).join(", ");
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: open }}
      accessibilityActions={held ? [{ name: "longpress", label: onMenu ? "Tab actions" : "Open beside" }] : undefined}
      onAccessibilityAction={held && ((e) => e.nativeEvent.actionName === "longpress" && held())}
      onPress={onPress}
      onLongPress={held}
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
