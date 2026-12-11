// A Claude Code session as a chat: header (its space's bar and tabs, or title, space · tab and state
// when the space isn't known; the Screen button), the feed
// (virtualized; opens at the bottom, follows new content only while at the bottom), the blocked
// card and the composer, which ride the keyboard. Renders full-screen on a phone and inside the
// detail pane of the wide layout, so it sizes from its own layout, never the window.
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AgentState } from "@/client/protocol";
import { useActive } from "@/lib/useActive";
import { useConnection } from "@/state/connect";
import { useAgent, useSession, useWatch } from "@/state/hooks";
import { agentsStore, loadEarlier, patchAgent } from "@/state/stores";
import { AppBar, Banner, Button, Icon, IconButton, Icons, Skeleton, StatusChip, Text } from "@/ui";
import { TerminalScreen } from "../screen/TerminalScreen";
import { ConnectionBanner } from "../shell/ConnectionBanner";
import { isShell } from "../inbox/model";
import { PaneLead } from "../shell/paneLead";
import { usePane } from "../shell/pane";
import { SpaceBar, useSpaceTabs } from "../shell/SpaceBar";
import { BlockedCard } from "./BlockedCard";
import { clearPending, prunePending, savedPlace, savePlace, takeTabSwitch, toggleRow, useOpenRows, usePending, type Place } from "./chatStore";
import { useChatKey } from "./useChatKey";
import { Composer } from "./Composer";
import { useViewerOpen } from "./PictureViewer";
import { feed, unmatchedSends, type FeedEntry } from "./feed";
import { FeedContext, type FeedActions } from "./feedContext";
import { FEED_VIEWABILITY, FeedRow, WORK_ROW } from "./FeedRows";
import { BOTTOM_WIDTH, GUTTER, READING_WIDTH } from "./layout";
import { ContentWidth } from "./Markdown";

const AT_END_SLOP = 48;
/** How long after a width change the reader's place is re-applied while rows re-measure (text
 *  re-flows, and after a density change every text mounts again). A touch ends it early. */
const RESTORE_MS = 1500;
const RESTORE_RETRIES_MS = [50, 150, 300, 600, 1000, 1400];


export function ChatScreen({ terminal }: { terminal: string }) {
  const key = useChatKey(terminal);
  // The picture viewer opened from this chat doesn't cover it: see useViewerOpen.
  const viewing = useViewerOpen(key);
  useWatch(terminal, useIsFocused() || viewing);
  const agent = useAgent(terminal);
  const session = useSession(terminal);
  // A meta from before the current watch (the chat was covered, or just reopened) may be out of
  // date: the inbox's state wins until a fresh one arrives.
  const meta = session.meta;
  const state: AgentState = (session.metaFresh ? meta?.state : undefined) ?? agent?.state ?? meta?.state ?? "unknown";

  useMarkSeen(terminal, agent?.unread ?? false, !!agent && isShell(agent));

  // Keyed by terminal: the router reuses this screen when a link or the wide layout's detail pane
  // switches to another chat, and a reused list keeps the old chat's scroll offset (an empty feed).
  if (session.unavailable || agent?.chat === false) return <TerminalScreen key={terminal} terminal={terminal} primary note={session.unavailable} />;

  return <Chat key={terminal} terminal={terminal} state={state} />;
}

function Chat({ terminal, state }: { terminal: string; state: AgentState }) {
  const connection = useConnection();
  const agent = useAgent(terminal);
  const session = useSession(terminal);
  const insets = useSafeAreaInsets();
  const meta = session.meta;
  const key = useChatKey(terminal);
  const space = useSpaceTabs(terminal);
  const open = useOpenRows(key);
  const pending = usePending(key);
  const listRef = useRef<LegendListRef>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [elevated, setElevated] = useState(false);
  const [atEnd, setAtEnd] = useState(true);
  const [fresh, setFresh] = useState(false);

  const active = state === "working" || state === "blocked";
  const cwd = session.info?.cwd ?? agent?.cwd ?? null;
  const entries = useMemo(
    () => feed({ blocks: session.blocks, results: session.results, active, open, pending, cwd }),
    [session.blocks, session.results, active, open, pending, cwd],
  );

  // Forget sends the transcript now shows.
  useEffect(() => {
    prunePending(key, unmatchedSends(pending, session.blocks));
  }, [key, pending, session.blocks]);

  // A new session in the terminal (/clear, a resumed or new conversation): sends shown as
  // pending belonged to the old one, or went into it, and the new transcript won't show them.
  const sessionId = session.info?.sessionId;
  const lastSession = useRef(sessionId);
  useEffect(() => {
    if (lastSession.current && sessionId && sessionId !== lastSession.current) clearPending(key);
    lastSession.current = sessionId;
  }, [key, sessionId]);

  // New rows while scrolled up: the jump button says so.
  const lastId = entries.at(-1)?.id;
  const seenLast = useRef(lastId);
  useEffect(() => {
    if (lastId !== seenLast.current && !atEnd) setFresh(true);
    seenLast.current = lastId;
  }, [lastId, atEnd]);

  const index = useMemo(() => new Set(entries.map((e) => e.id)), [entries]);
  const animate = useActive();
  const actions = useMemo<FeedActions>(
    () => ({
      cwd,
      chat: key,
      animate,
      isOpen: (id) => open.has(id),
      toggle: (id) => {
        // Keep the toggled row where it is on screen while the rows below it grow or shrink.
        const anchor = anchorFor(id, index);
        const list = listRef.current;
        if (list && anchor) {
          list.cancelScroll();
          list.anchorVisibleContent({ key: anchor });
        }
        toggleRow(key, id);
      },
    }),
    [cwd, open, index, key, animate],
  );

  // The reader's place: the row at the top of the screen, and how far into it, when they last
  // let go of the list (null while following the end). A width change (folding or unfolding the
  // phone, split screen, the wide layout's pane) re-flows every row, and the scroll offset then
  // points somewhere else in the conversation. For a moment after it, the list is scrolled back
  // to this row each time sizes change, so the same row is at the top in both directions, also
  // when a fold changes the width twice. The place is read only at rest after a person scrolled,
  // never from the re-layout's own scroll events.
  const place = useRef<Place | null>(null);
  const restore = useRef<(Place & { until: number }) | null>(null);
  const readPlace = (): Place | null => {
    const list = listRef.current;
    const st = list?.getState();
    if (!list || !st || st.isAtEnd || st.distanceFromEnd < AT_END_SLOP) return null;
    if (st.scroll <= 2) return { key: null, fraction: 0 };
    const a = list.anchorVisibleContent({ hold: false });
    const i = a ? st.indexByKey(a.key) : undefined;
    if (!a || i === undefined) return null;
    const size = st.sizeAtIndex(i);
    return { key: a.key, fraction: size > 0 ? Math.min(1, Math.max(0, a.offset / size)) : 0 };
  };
  const rememberPlace = () => {
    if (!restore.current) place.current = readPlace();
  };
  const applyPlace = () => {
    const r = restore.current;
    const list = listRef.current;
    if (!r || !list) return;
    const st = list.getState();
    const i = r.key === null ? -1 : st.indexByKey(r.key);
    if (Date.now() > r.until || i === undefined) {
      restore.current = null;
      return;
    }
    if (i === -1) return void list.scrollToOffset({ offset: 0, animated: false });
    list.scrollToIndex({ index: i, viewOffset: -r.fraction * st.sizeAtIndex(i), viewPosition: 0, animated: false });
  };
  const onLayout = (e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    if (next === width) return;
    if (width > 0) {
      // No place: the person hasn't left the end, which the list follows by itself
      // (maintainScrollAtEnd). The list's state mid-resize is no guide, so it isn't read here.
      const target = restore.current ?? place.current;
      if (target) {
        restore.current = { ...target, until: Date.now() + RESTORE_MS };
        place.current = target;
      }
    }
    setWidth(next);
  };
  useEffect(() => {
    if (!restore.current) return;
    const timers = RESTORE_RETRIES_MS.map((ms) => setTimeout(applyPlace, ms));
    requestAnimationFrame(applyPlace);
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);
  const gutter = Math.max(GUTTER, (width - READING_WIDTH) / 2);
  const content = useMemo(() => ({ width: Math.max(0, width - 2 * gutter), gutter }), [width, gutter]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const top = e.nativeEvent.contentOffset.y > 2;
    if (top !== elevated) setElevated(top);
    syncEnd();
  };
  // At the end, as the list sees it: scrolling, and content growing or shrinking under a still
  // finger (a turn folding when the agent finishes) both change it.
  const syncEnd = () => {
    const st = listRef.current?.getState();
    if (!st) return;
    const end = st.isAtEnd || st.distanceFromEnd < AT_END_SLOP;
    setAtEnd(end);
    if (end) setFresh(false);
  };
  const ready = session.loaded && width > 0;
  // The list draws its rows only once it has laid them out and made its first scroll (its
  // readyToRender): until then, a frame on a free JS thread but seconds on a busy one, the skeleton
  // stays over it. It returns whenever the list starts over (fresh data). An empty feed never gets
  // ready (its scroll to the end waits for data) and has nothing hidden, so it shows no skeleton.
  const [listReady, setListReady] = useState(false);
  useEffect(() => {
    if (!ready) return setListReady(false);
    return listRef.current?.getState().listen("readyToRender", (on) => {
      if (!on) setListReady(false);
    });
  }, [ready]);

  // Back in a chat left earlier through a space's tab: at the reader's old place. Leaving it saves
  // the place; at the end there is none. Opened any other way, a chat starts at the end.
  const [viaTab] = useState(() => takeTabSwitch(terminal));
  const resumed = useRef(false);
  useEffect(() => {
    if (!ready || resumed.current) return;
    resumed.current = true;
    const saved = viaTab ? savedPlace(key) : null;
    if (!saved) return;
    place.current = saved;
    restore.current = { ...saved, until: Date.now() + RESTORE_MS };
    requestAnimationFrame(applyPlace);
    RESTORE_RETRIES_MS.forEach((ms) => setTimeout(applyPlace, ms));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  useEffect(
    () => () => {
      // Closed before it showed anything: keep what was saved.
      if (resumed.current) savePlace(key, place.current);
    },
    [key],
  );

  useEffect(() => {
    if (!ready) return;
    const st = listRef.current?.getState();
    return st?.listen("totalSize", () =>
      requestAnimationFrame(() => {
        applyPlace();
        syncEnd();
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // The first pane pushes the Screen page; the second pane swaps its chat for the screen.
  const pane = usePane();
  const showScreen = () => pane.showScreen(terminal);
  const kb = useReanimatedKeyboardAnimation();
  const bottomStyle = useAnimatedStyle(() => ({ height: Math.max(-kb.height.value, insets.bottom) }));
  // A dialog stays on screen across a re-watch (no jump to the composer and back), but its
  // options only work on a fresh meta: an older one may have been answered at the desktop.
  const blocked = state === "blocked" && !!meta && (session.metaFresh || meta.state === "blocked");
  const subtitle = [agent?.space, agent?.tab].filter(Boolean).join(" · ");
  const screenButton = <IconButton icon={Icons.Terminal} label="Show the terminal screen" onPress={showScreen} />;

  return (
    <View className="flex-1 bg-screen" onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      {space ? (
        <SpaceBar terminal={terminal} space={space} elevated={elevated} right={screenButton} />
      ) : (
        <AppBar
          lead={<PaneLead terminal={terminal} />}
          elevated={elevated}
          subtitle={
            <View className="min-w-0">
              <Text variant="headline" numberOfLines={1} ellipsizeMode="middle">
                {meta?.title || agent?.title || terminal}
              </Text>
              <View className="mt-0.5 flex-row items-center gap-2">
                <StatusChip state={state} size="sm" />
                {!!subtitle && (
                  <Text variant="caption" tone="muted" numberOfLines={1} className="shrink">
                    {subtitle}
                  </Text>
                )}
              </View>
            </View>
          }
          right={screenButton}
        />
      )}
      <ConnectionBanner className="mx-4 mb-2" />
      <View className="flex-1" onLayout={onLayout}>
        {!session.loaded || width === 0 ? (
          <FeedSkeleton />
        ) : (
          <ContentWidth.Provider value={content}>
            <FeedContext.Provider value={actions}>
              <LegendList
                ref={listRef}
                data={entries}
                extraData={actions}
                keyExtractor={(e) => e.id}
                getItemType={itemType}
                getFixedItemSize={fixedSize}
                itemsAreEqual={sameEntry}
                renderItem={({ item }) => <FeedRow entry={item} />}
                estimatedItemSize={72}
                drawDistance={800}
                initialScrollAtEnd
                // Rows measure taller or shorter than estimated, and the dialog card can take
                // height in the same frame: settle on the true end once everything is placed.
                onReady={() =>
                  requestAnimationFrame(() => {
                    if (restore.current) applyPlace();
                    else listRef.current?.scrollToEnd({ animated: false });
                    setListReady(true);
                  })
                }
                maintainScrollAtEnd={{ animated: false, on: { dataChange: true, itemLayout: true, layout: true } }}
                maintainScrollAtEndThreshold={0.05}
                maintainVisibleContentPosition
                // Rows ask whether they are on screen (the live row's shimmer pauses when not).
                viewabilityConfig={FEED_VIEWABILITY}
                // Rows remount when reused: their state (expanded, measured) belongs to one entry.
                recycleItems={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                onScroll={onScroll}
                onScrollBeginDrag={() => (restore.current = null)}
                onScrollEndDrag={rememberPlace}
                onMomentumScrollEnd={rememberPlace}
                scrollEventThrottle={32}
                contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: 12 }}
                ListHeaderComponent={<EarlierControl terminal={terminal} />}
              />
            </FeedContext.Provider>
          </ContentWidth.Provider>
        )}
        {ready && !listReady && entries.length > 0 && (
          <View pointerEvents="none" className="absolute inset-0 bg-screen">
            <FeedSkeleton />
          </View>
        )}
        {!atEnd && session.loaded && (
          <View pointerEvents="box-none" className="absolute bottom-3 left-0 right-0 items-center">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={fresh ? "New messages. Jump to the latest" : "Jump to the latest"}
              onPress={() => {
                setFresh(false);
                place.current = restore.current = null;
                listRef.current?.scrollToEnd({ animated: true });
              }}
              className="h-10 flex-row items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 shadow-sm active:bg-surface-2"
            >
              <Icon icon={Icons.ArrowDown} size={16} tone={fresh ? "accent-text" : "fg-muted"} />
              <Text variant="label" weight="medium" tone={fresh ? "accent" : "muted"}>
                {fresh ? "New messages" : "Latest"}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
      {/* While Claude waits on a dialog the card takes the composer's place: nothing can be sent anyway. */}
      {blocked ? (
        <View className="w-full shrink self-center" style={{ maxWidth: BOTTOM_WIDTH + 24 }}>
          <BlockedCard terminal={terminal} meta={meta!} stale={!session.metaFresh} onShowScreen={showScreen} maxHeight={height * 0.62} />
        </View>
      ) : (
        (meta || connection) && <Composer terminal={terminal} gate={meta?.input ?? null} fresh={session.metaFresh} background={meta?.background} />
      )}
      <Animated.View style={bottomStyle} className="bg-screen" />
    </View>
  );
}

function EarlierControl({ terminal }: { terminal: string }) {
  const connection = useConnection();
  const session = useSession(terminal);
  if (!session.earlier && !session.history.error) return <View className="h-2" />;
  return (
    <View className="items-center gap-2 pb-2 pt-3">
      {session.history.error && <Banner tone="error" title="Could not load earlier turns" message={session.history.error} className="self-stretch" />}
      {session.earlier && (
        <Button
          label={session.history.loading ? "Loading…" : "Show earlier"}
          loading={session.history.loading}
          icon={Icons.ArrowUp}
          size="sm"
          className="self-center"
          onPress={() => connection && loadEarlier(terminal, (c) => connection.history(terminal, c))}
        />
      )}
      {session.history.busy && (
        <Text variant="caption" tone="muted" className="px-6 text-center" accessibilityLiveRegion="polite">
          The computer has too many chats open right now. Try again in a moment.
        </Text>
      )}
    </View>
  );
}

function FeedSkeleton() {
  return (
    <View className="flex-1 justify-end gap-4 px-4 pb-4">
      <View className="items-end">
        <Skeleton width="62%" height={44} radius={20} />
      </View>
      <Skeleton width="40%" height={14} />
      <Skeleton width="92%" height={14} />
      <Skeleton width="84%" height={14} />
      <Skeleton width="70%" height={14} />
      <View className="items-end">
        <Skeleton width="48%" height={44} radius={20} />
      </View>
      <Skeleton width="56%" height={14} />
    </View>
  );
}

// ------------------------------------------------------------------ list helpers

function itemType(e: FeedEntry): string {
  if ((e.type === "tool" || e.type === "thought" || e.type === "agent") && e.open) return `${e.type}:open`;
  return e.type;
}

/** Closed work rows have a known height; everything else is measured. */
function fixedSize(e: FeedEntry): number | undefined {
  switch (e.type) {
    case "fold":
    case "group":
      return WORK_ROW;
    case "tool":
    case "thought":
    case "agent":
      return e.open ? undefined : WORK_ROW;
    default:
      return undefined;
  }
}

/** Rows are rebuilt on every change, but their fields point at the same blocks and results. */
function sameEntry(a: FeedEntry, b: FeedEntry): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.id !== b.id) return false;
  const ka = Object.keys(a) as (keyof FeedEntry)[];
  return ka.every((k) => a[k] === b[k]);
}

/** The list row that holds a toggle: the row itself, or the call whose output or diff it is. */
function anchorFor(id: string, rows: ReadonlySet<string>): string | null {
  if (rows.has(id)) return id;
  const m = id.match(/^(?:out|diff|prompt|more):([^:]+)/);
  if (!m) return null;
  for (const key of [m[1]!, `tool:${m[1]}`, `agent:${m[1]}`]) if (rows.has(key)) return key;
  return null;
}

// ------------------------------------------------------------------ seen

/** Tell the bridge the chat was looked at: when it opens, and when it turns unread while open. A
 *  terminal that runs no agent has nothing to be read (the bridge refuses `seen` there) until an
 *  agent starts in it. */
function useMarkSeen(terminal: string, unread: boolean, agentless: boolean) {
  const connection = useConnection();
  const [focused, setFocused] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const opened = useRef(false);
  const refused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setForeground(s === "active"));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!connection || !focused || !foreground || agentless || refused.current) return;
    if (opened.current && !unread) return;
    opened.current = true;
    const was = unread;
    patchAgent(terminal, { unread: false });
    connection.seen(terminal).then(
      (r) => r.ok || undo(),
      () => undo(),
    );
    // The bridge kept it unread (writes not allowed, or an error): show that again, and don't
    // retry while this chat stays open.
    function undo() {
      refused.current = true;
      if (was && agentsStore.getState().byTerminal[terminal]?.unread === false) patchAgent(terminal, { unread: true });
    }
  }, [connection, focused, foreground, agentless, unread, terminal]);
}
