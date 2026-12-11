// The inbox: every agent on the active computer, grouped by space like the desktop sidebar (or by
// what it needs from you, or not at all, or only the spaces, a row each: List options). Two exports with fixed props: InboxScreen
// is the `/` route (the whole inbox on a phone; the empty detail pane on a wide screen), InboxPane
// is the wide layout's left pane. Both render InboxView, whose view state (filter, folds, options,
// search) lives in stores, so folding the phone keeps it.
import type { LegendListRenderItemProps } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useGlobalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Pressable, RefreshControl, ScrollView, TextInput, View, type TextInputInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DEMO_MACHINE } from "@/client/demo/data";
import type { AgentSummary } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { useNow } from "@/lib/useNow";
import { openAgent } from "@/navigation";
import { getConnection } from "@/state/connect";
import { useAgents, useConnectionStatus, useFeature, useSidebar } from "@/state/hooks";
import { useMachines } from "@/state/machines";
import { useColors, useTypeScale } from "@/theme/appearance";
import { fonts } from "@/theme/tokens";
import { AppBar, Chip, EmptyState, Icon, IconButton, Icons, Skeleton, Text, useIsWide } from "@/ui";
import { SettingsButton } from "@/features/update/SettingsButton";
import { ConnectionBanner } from "../shell/ConnectionBanner";
import { AgentActionsSheet, type AgentActions } from "./AgentActionsSheet";
import { AgentRow, HelpersToggle, ROW } from "./AgentRow";
import { DemoControls } from "./DemoControls";
import { HibernatedSheet } from "./HibernatedSheet";
import { ListOptionsSheet } from "./ListOptionsSheet";
import { MachineSwitcher, useCanSwitchMachine } from "./MachineSwitcher";
import { agentsInWorkspace, buildInbox, FILTER_LABEL, keepUnchanged, needsYou, parentsWithHelpers, placeLine, summaryLine, workspaceCounts, type InboxFilter, type InboxItem, type SectionId } from "./model";
import type { Density } from "./options";
import { useInboxPrefs, useInboxSearch, useListOptions } from "./prefs";
import { markRead } from "./markRead";
import { HibernatedRow, NewSpaceRow, SPACE_ROW, SpaceAgentRow, SpaceHeader, SpaceHelpersToggle, SpaceListRow, textLeft } from "./SpaceRows";
import { useNewSpace } from "../shell/newSpaceStore";
import { useManage } from "../shell/manageStore";
import { useNewTerminal } from "../shell/newTerminalStore";
import { useSecondShown } from "../shell/paneLead";
import { usePanes } from "../shell/paneStore";
import { spaceEntry } from "./spaceTabs";
import { hasWorkspaces, SpaceIndex, WORKSPACE_LABEL, type SpaceInfo, type WorkspaceChoice } from "./spaces";
import { SwipeRow, type SwipeAction } from "./SwipeRow";
import { WorkspaceSwitch } from "./WorkspaceSwitch";

/** The `/` route. Narrow: the inbox. Wide: the detail pane with nothing selected. */
export function InboxScreen() {
  const wide = useIsWide();
  if (wide) return <NothingSelected />;
  return <InboxView />;
}

/** The wide layout's left pane. */
export function InboxPane() {
  return <InboxView />;
}

function NothingSelected() {
  const { list, received } = useAgents();
  const waiting = useShownAgents(list).filter(needsYou).length;
  return (
    <View className="flex-1 bg-screen">
      <EmptyState
        className="pb-16"
        icon={Icons.MessageSquare}
        title={received && waiting > 0 ? `${waiting} ${waiting === 1 ? "agent needs" : "agents need"} you` : "Pick an agent"}
        message={received && waiting > 0 ? "Pick one on the left to answer it." : "Its conversation opens here."}
      />
    </View>
  );
}

// ------------------------------------------------------------------ the view

type AgentItem = Extract<InboxItem, { type: "agent" }>;

/**
 * One agent's row with its swipe actions. Memoized: the list's renderItem runs for every row on
 * each agents frame, and a row whose item and options are the same skips its swipe gesture and
 * animated views (keepUnchanged keeps the item's object for it).
 */
const InboxAgentItem = memo(function InboxAgentItem({
  item,
  bySpace,
  hasHelpers,
  hidePlace,
  selected,
  now,
  avatars,
  preview,
  density,
  onPress,
  onLongPress,
  onMore,
}: {
  item: AgentItem;
  bySpace: boolean;
  hasHelpers: boolean;
  hidePlace: boolean;
  selected: boolean;
  now: number;
  avatars: boolean;
  preview: boolean;
  density: Density;
  onPress: (a: AgentSummary) => void;
  onLongPress: (a: AgentSummary) => void;
  onMore: (terminal: string) => void;
}) {
  const a = item.agent;
  const left = useMemo<SwipeAction | null>(
    () => (a.unread ? { icon: Icons.CheckCheck, label: "Read", tone: "accent", onTrigger: () => markRead(a) } : null),
    [a],
  );
  const right = useMemo<SwipeAction>(() => ({ icon: Icons.Ellipsis, label: "More", tone: "neutral", onTrigger: () => onMore(a.terminal) }), [a.terminal, onMore]);
  return (
    <SwipeRow left={left} right={right}>
      {bySpace ? (
        <SpaceAgentRow
          agent={a}
          look={item.look}
          depth={item.depth}
          hasHelpers={hasHelpers}
          lastHelper={item.lastHelper}
          match={item.match}
          selected={selected}
          now={now}
          worktree={item.worktree}
          avatars={avatars}
          preview={preview}
          density={density}
          onPress={onPress}
          onLongPress={onLongPress}
        />
      ) : (
        <AgentRow
          agent={a}
          depth={item.depth}
          hasHelpers={hasHelpers}
          lastHelper={item.lastHelper}
          hidePlace={hidePlace}
          match={item.match}
          selected={selected}
          now={now}
          space={avatars ? item.space : null}
          look={item.look}
          preview={preview}
          density={density}
          onPress={onPress}
          onLongPress={onLongPress}
        />
      )}
    </SwipeRow>
  );
});

type SpaceRowItem = Extract<InboxItem, { type: "spaceRow" }>;

/** A space's row in the spaces view; a swipe marks everything in it read. Memoized like an agent's row. */
const InboxSpaceItem = memo(function InboxSpaceItem({
  item,
  selected,
  now,
  avatars,
  git,
  density,
  onPress,
  onNewTerminal,
  onRead,
}: {
  item: SpaceRowItem;
  selected: boolean;
  now: number;
  avatars: boolean;
  git: boolean;
  density: Density;
  onPress: (space: SpaceInfo) => void;
  onNewTerminal?: (space: SpaceInfo) => void;
  onRead: (space: SpaceInfo) => void;
}) {
  const { space, unread } = item;
  const left = useMemo<SwipeAction | null>(() => (unread > 0 ? { icon: Icons.CheckCheck, label: "Read", tone: "accent", onTrigger: () => onRead(space) } : null), [unread, space, onRead]);
  return (
    <SwipeRow left={left}>
      <SpaceListRow item={item} selected={selected} now={now} avatars={avatars} git={git} density={density} onPress={onPress} onNewTerminal={onNewTerminal} />
    </SwipeRow>
  );
});

function InboxView() {
  const wide = useIsWide();
  const insets = useSafeAreaInsets();
  const { list, byTerminal, received } = useAgents();
  const sidebar = useSidebar();
  const options = useListOptions();
  const sidebarChanged = useInboxPrefs((s) => s.sidebarChanged);
  const pickWorkspace = useInboxPrefs((s) => s.pickWorkspace);
  const status = useConnectionStatus();
  const filter = useInboxPrefs((s) => s.filter);
  const collapsedList = useInboxPrefs((s) => s.collapsed);
  const toggleCollapsed = useInboxPrefs((s) => s.toggleCollapsed);
  const pruneCollapsed = useInboxPrefs((s) => s.pruneCollapsed);
  const searchOpen = useInboxSearch((s) => s.open);
  const query = useInboxSearch((s) => s.query);
  const { terminal: selectedParam } = useGlobalSearchParams<{ terminal?: string }>();
  const selected = wide ? selectedParam : undefined;
  // The second pane's agent is on screen too.
  const besideShown = useSecondShown();
  const besideTerminal = usePanes((s) => s.second?.terminal);
  const beside = besideShown ? besideTerminal : undefined;
  const now = useNow();
  const [elevated, setElevated] = useState(false);
  const [sheetFor, setSheetFor] = useState<string | null>(null);
  const [hibernatedOpen, setHibernatedOpen] = useState(false);

  const collapsed = useMemo(() => new Set(collapsedList), [collapsedList]);
  // Rows that did not change keep their objects, so an agents frame re-renders only the rows it changed.
  const lastItems = useRef<readonly InboxItem[] | null>(null);
  const inbox = useMemo(() => {
    const built = buildInbox(list, { filter, query: searchOpen ? query : "", collapsed, sidebar, list: options });
    const items = keepUnchanged(lastItems.current, built.items);
    lastItems.current = items;
    return { ...built, items };
  }, [list, filter, query, searchOpen, collapsed, sidebar, options]);
  const counts = useMemo(() => workspaceCounts(list, sidebar), [list, sidebar]);
  const listExtra = useMemo(() => ({ inbox, selected, beside }), [inbox, selected, beside]);
  const spacesView = options.view === "spaces";
  // A search in the spaces view lists agents under their spaces.
  const bySpace = spacesView || options.groupBy === "space";
  // The spaces of the agents on screen: their rows are the selected ones in the spaces view.
  const spaceIndex = useMemo(() => new SpaceIndex(sidebar), [sidebar]);
  const spaceKeyOf = (terminal?: string) => {
    const a = terminal ? byTerminal[terminal] : undefined;
    return a ? spaceIndex.of(a).key : null;
  };
  const selectedSpace = spaceKeyOf(selected);
  const besideSpace = spaceKeyOf(beside);

  // A workspace picked on the phone holds until the desktop switches.
  useEffect(() => sidebarChanged(sidebar), [sidebar, sidebarChanged]);

  useEffect(() => {
    if (received) pruneCollapsed(parentsWithHelpers(list));
  }, [received, list, pruneCollapsed]);

  const open = useCallback(
    (a: AgentSummary, view: "chat" | "screen" = "chat") => {
      // An agent's own page is its chat, or its screen when it has no chat (under its space's
      // tabs either way). The screen of an agent with a chat is a page over the chat.
      const page = view === "screen" && a.chat;
      // The agent's own page marks it read when it opens; the screen over a chat doesn't.
      if (page) markRead(a);
      openAgent(a.terminal, { wide, chat: !page, replace: wide && !!selectedParam });
    },
    [wide, selectedParam],
  );

  const actions = useMemo<AgentActions>(() => ({ open, markRead }), [open]);

  // A new terminal from the list opens in the first pane, as an agent tapped here does.
  const canStart = useFeature("terminals");
  const newTerminal = useCallback(
    (space: SpaceInfo) => {
      haptic("select");
      useNewTerminal.getState().open({ space, go: (t) => openAgent(t, { wide, chat: true, replace: wide && !!selectedParam }) });
    },
    [wide, selectedParam],
  );
  // A long press on a space: its menu (new terminal, rename, close) where the bridge can rename
  // and close, else the new terminal alone as before.
  const canManage = useFeature("manage");
  const spaceMenu = useCallback(
    (space: SpaceInfo) => {
      if (!canManage) return newTerminal(space);
      haptic("select");
      useManage.getState().open({ kind: "space", space, newTerminal: canStart ? () => newTerminal(space) : undefined });
    },
    [canManage, canStart, newTerminal],
  );
  // A new space's terminal opens the same way.
  const canMakeSpaces = useFeature("spaces");
  const newSpace = useCallback(() => {
    haptic("select");
    useNewSpace.getState().open({ go: (t) => openAgent(t, { wide, chat: true, replace: wide && !!selectedParam }) });
  }, [wide, selectedParam]);
  const onPress = useCallback((a: AgentSummary) => open(a), [open]);
  // Every agent of the space counts, also those the filter, search or options hide.
  const openSpace = useCallback(
    (space: SpaceInfo) => {
      const a = spaceEntry(list, sidebar, space.key);
      if (a) open(a);
    },
    [list, sidebar, open],
  );
  // A space's row: the space stays on the agent that is open there already.
  const openSpaceRow = useCallback(
    (space: SpaceInfo) => {
      if (selectedSpace !== space.key) openSpace(space);
    },
    [selectedSpace, openSpace],
  );
  const readSpace = useCallback((space: SpaceInfo) => list.filter((a) => a.unread && spaceIndex.of(a).key === space.key).forEach(markRead), [list, spaceIndex]);
  const onLongPress = useCallback((a: AgentSummary) => {
    haptic("select");
    setSheetFor(a.terminal);
  }, []);

  const renderItem = useCallback(
    ({ item, index }: LegendListRenderItemProps<InboxItem>) => {
      if (item.type === "section") return <SectionHeader section={item.section} title={item.title} count={item.count} />;
      if (item.type === "space")
        return (
          <SpaceHeader
            space={item.space}
            look={item.look}
            label={item.label}
            worktree={item.worktree}
            avatars={options.show.avatars}
            git={options.show.git}
            onPress={openSpace}
            onNewTerminal={(canStart || canManage) && item.space.known ? spaceMenu : undefined}
          />
        );
      if (item.type === "spaceRow")
        return (
          <InboxSpaceItem
            item={item}
            selected={item.space.key === selectedSpace || item.space.key === besideSpace}
            now={now}
            avatars={options.show.avatars}
            git={options.show.git}
            density={options.density}
            onPress={openSpaceRow}
            onNewTerminal={(canStart || canManage) && item.space.known ? spaceMenu : undefined}
            onRead={readSpace}
          />
        );
      if (item.type === "hibernated") return <HibernatedRow count={item.count} onPress={() => setHibernatedOpen(true)} />;
      if (item.type === "helpers") {
        const fold = () => {
          haptic("select");
          toggleCollapsed(item.parent);
        };
        return bySpace ? (
          <SpaceHelpersToggle total={item.total} hidden={item.hidden} collapsed={item.collapsed} avatars={options.show.avatars} worktree={item.worktree} dim={item.look.dim} onPress={fold} />
        ) : (
          <HelpersToggle total={item.total} hidden={item.hidden} collapsed={item.collapsed} onPress={fold} />
        );
      }
      const a = item.agent;
      const parent = item.depth === 1 && a.parent ? byTerminal[a.parent] : undefined;
      return (
        <InboxAgentItem
          item={item}
          bySpace={bySpace}
          hasHelpers={inbox.items[index + 1]?.type === "helpers"}
          hidePlace={!!parent && placeLine(parent) === placeLine(a)}
          selected={selected === a.terminal || beside === a.terminal}
          now={now}
          avatars={options.show.avatars}
          preview={options.show.preview}
          density={options.density}
          onPress={onPress}
          onLongPress={onLongPress}
          onMore={setSheetFor}
        />
      );
    },
    [beside, besideSpace, byTerminal, bySpace, canManage, canStart, inbox.items, spaceMenu, now, onLongPress, onPress, openSpace, openSpaceRow, options, readSpace, selected, selectedSpace, toggleCollapsed],
  );

  const body = (() => {
    if (!received)
      return (
        <View className="flex-1">
          <ConnectionBanner className="mx-4 mb-2 mt-1" />
          {status.kind !== "denied" && (bySpace ? <SpaceSkeletonList avatars={options.show.avatars} /> : <SkeletonList />)}
        </View>
      );
    if (list.length === 0)
      return (
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom }} refreshControl={<Refresher />}>
          <ConnectionBanner className="mx-4 mb-2 mt-1" />
          {/* Raised a little above the true center, where the eye expects it. */}
          <EmptyState
            className="pb-24"
            icon={Icons.Inbox}
            title="No agents running"
            message="Start Claude Code or another coding agent in a Herdr terminal and it shows up here."
            action={canMakeSpaces ? { label: "New space", onPress: newSpace } : undefined}
          />
        </ScrollView>
      );
    return (
      // The Reanimated variant: with the plain one, Android's RefreshControl wrapper keeps the
      // native scroll offset from the sticky section headers, so they scroll away.
      <AnimatedLegendList
        data={inbox.items}
        renderItem={renderItem}
        keyExtractor={(i) => i.key}
        getItemType={(i) => (i.type === "agent" || i.type === "helpers" ? `${i.type}:${bySpace ? "space" : options.groupBy}` : i.type)}
        // Low rather than high: Legend List pools containers from it, and short space headers and
        // two-line rows would otherwise run the pool dry.
        estimatedItemSize={spacesView ? 52 : bySpace ? 40 : 64}
        // Rows keep local state (swipe position, pressed look): a reused row must start fresh.
        recycleItems={false}
        showImmediately
        stickyHeaderIndices={inbox.stickyIndices}
        // The rows on screen change with the open agents too, also while the list was put away.
        extraData={listExtra}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={<ListTop />}
        ListEmptyComponent={<NoMatches filter={filter} query={searchOpen ? query : ""} workspace={inbox.workspace} hidden={inbox.hiddenByOptions} />}
        // Not among search results: a search looks for agents.
        ListFooterComponent={canMakeSpaces && !searchOpen && inbox.items.length > 0 ? <NewSpaceRow onPress={newSpace} tight={inbox.items.at(-1)?.type === "hibernated"} /> : null}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={<Refresher />}
        onScroll={(e) => {
          const next = e.nativeEvent.contentOffset.y > 2;
          if (next !== elevated) setElevated(next);
        }}
        scrollEventThrottle={32}
      />
    );
  })();

  return (
    <View className="flex-1 bg-screen">
      <InboxHeader elevated={elevated && !searchOpen} />
      {/* Search looks at every workspace, so the switch steps aside while it is open. */}
      {received && hasWorkspaces(sidebar) && !searchOpen && <WorkspaceSwitch shown={inbox.workspace} counts={counts} onPick={(w) => pickWorkspace(sidebar, w)} />}
      {searchOpen && <SearchField />}
      {body}
      <AgentActionsSheet terminal={sheetFor} onClose={() => setSheetFor(null)} actions={actions} />
      <HibernatedSheet open={hibernatedOpen} spaces={inbox.hibernated} onClose={() => setHibernatedOpen(false)} />
    </View>
  );
}

// ------------------------------------------------------------------ header

function InboxHeader({ elevated }: { elevated: boolean }) {
  const active = useMachines((s) => s.active);
  const machines = useMachines((s) => s.machines);
  const status = useConnectionStatus();
  const { list, received } = useAgents();
  const shownAgents = useShownAgents(list);
  const canSwitch = useCanSwitchMachine();
  const searchOpen = useInboxSearch((s) => s.open);
  const setSearchOpen = useInboxSearch((s) => s.setOpen);
  const [switcher, setSwitcher] = useState(false);
  const [demoControls, setDemoControls] = useState(false);
  const [listOptions, setListOptions] = useState(false);

  const demo = active?.kind === "demo";
  const name = demo ? DEMO_MACHINE : (machines.find((m) => active?.kind === "machine" && m.id === active.id)?.name ?? "No computer");
  const line =
    status.kind === "online"
      ? received
        ? summaryLine(shownAgents)
        : "Loading agents…"
      : status.kind === "connecting"
        ? status.attempt > 0
          ? "Reconnecting…"
          : "Connecting…"
        : status.kind === "offline"
          ? "Offline"
          : status.kind === "denied"
            ? "Pairing no longer valid"
            : "Not connected";

  const title = (
    <View className="min-w-0 flex-row items-center gap-1.5">
      <Text variant="headline" numberOfLines={1} className="shrink">
        {name}
      </Text>
      {canSwitch && <Icon icon={Icons.ChevronsUpDown} size={16} tone="fg-subtle" />}
      {demo && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Demo mode"
          accessibilityHint="Long-press for demo controls"
          onLongPress={() => {
            haptic("select");
            setDemoControls(true);
          }}
          hitSlop={8}
          className="min-h-5 justify-center rounded-full bg-accent-soft px-2 py-px"
        >
          <Text variant="micro" weight="medium" tone="accent" maxFontSizeMultiplier={1.3}>
            DEMO
          </Text>
        </Pressable>
      )}
    </View>
  );

  return (
    <>
      <AppBar
        elevated={elevated}
        subtitle={
          <Pressable
            disabled={!canSwitch}
            accessibilityRole={canSwitch ? "button" : undefined}
            accessibilityLabel={canSwitch ? `${name}. Switch computer` : undefined}
            onPress={() => {
              haptic("tap");
              setSwitcher(true);
            }}
            className="min-h-11 max-w-full justify-center self-start"
          >
            {title}
            <Text variant="caption" tone={status.kind === "denied" ? "error" : status.kind === "offline" ? "blocked" : "muted"} numberOfLines={1}>
              {line}
            </Text>
          </Pressable>
        }
        right={
          <>
            <IconButton icon={searchOpen ? Icons.X : Icons.Search} label={searchOpen ? "Close search" : "Search agents"} onPress={() => setSearchOpen(!searchOpen)} />
            <IconButton icon={Icons.SlidersHorizontal} label="List options" onPress={() => setListOptions(true)} />
            <SettingsButton />
          </>
        }
      />
      {canSwitch && <MachineSwitcher open={switcher} onClose={() => setSwitcher(false)} />}
      {demo && <DemoControls open={demoControls} onClose={() => setDemoControls(false)} />}
      <ListOptionsSheet open={listOptions} onClose={() => setListOptions(false)} />
    </>
  );
}

/** The agents of the workspace on screen, for the summary line and the chip counts. */
function useShownAgents(list: readonly AgentSummary[]): AgentSummary[] {
  const sidebar = useSidebar();
  const matchMac = useInboxPrefs((s) => s.matchMac);
  const workspace = useInboxPrefs((s) => s.workspace);
  const base = useInboxPrefs((s) => s.base);
  return useMemo(() => agentsInWorkspace(list, sidebar, { matchMac, workspace, base }), [list, sidebar, matchMac, workspace, base]);
}

// ------------------------------------------------------------------ search, filters, refresh

function SearchField() {
  const colors = useColors();
  const type = useTypeScale();
  const query = useInboxSearch((s) => s.query);
  const setQuery = useInboxSearch((s) => s.setQuery);
  const setOpen = useInboxSearch((s) => s.setOpen);
  const [autoFocus] = useState(() => useInboxSearch.getState().focus);
  useEffect(() => useInboxSearch.getState().focused(), []);
  const input = useRef<TextInputInstance>(null);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [setOpen]);

  return (
    <View className="border-b border-border bg-screen px-4 pb-2.5">
      <View className="min-h-11 flex-row items-center gap-2 rounded-full bg-surface-2 pl-3.5 pr-1">
        <Icon icon={Icons.Search} size={18} tone="fg-subtle" />
        <TextInput
          ref={input}
          autoFocus={autoFocus}
          value={query}
          onChangeText={setQuery}
          placeholder="Title, space, tab or folder"
          placeholderTextColor={colors["fg-subtle"]}
          selectionColor={colors["accent-soft"]}
          cursorColor={colors.accent}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          maxFontSizeMultiplier={1.6}
          accessibilityLabel="Search agents"
          style={{ flex: 1, color: colors.fg, fontFamily: fonts.regular, fontSize: type.body.size, paddingVertical: 8 }}
        />
        {query.length > 0 && (
          <IconButton
            icon={Icons.X}
            size={16}
            label="Clear search"
            tone="fg-muted"
            onPress={() => {
              setQuery("");
              input.current?.focus();
            }}
          />
        )}
      </View>
    </View>
  );
}

/** Above the rows: the connection banner and, when List options turn them on, the filter chips. */
function ListTop() {
  const chips = useInboxPrefs((s) => s.show.chips);
  return (
    <View>
      <ConnectionBanner className="mx-4 mb-1 mt-1" />
      {chips && <FilterChips />}
    </View>
  );
}

function FilterChips() {
  const filter = useInboxPrefs((s) => s.filter);
  const setFilter = useInboxPrefs((s) => s.setFilter);
  const all = useAgents().list;
  const shown = useShownAgents(all);
  // A search looks at both workspaces, and so do the counts beside it.
  const searching = useInboxSearch((s) => s.open && s.query.trim() !== "");
  const list = searching ? all : shown;
  const counts: Record<InboxFilter, number> = {
    all: list.length,
    needs: list.filter(needsYou).length,
    unread: list.filter((a) => a.unread).length,
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-4 pb-1 pt-1.5">
      {(["all", "needs", "unread"] as const).map((f) => (
        <Chip key={f} label={f === "all" ? FILTER_LABEL[f] : `${FILTER_LABEL[f]} ${counts[f]}`} selected={filter === f} onPress={() => setFilter(f)} />
      ))}
    </ScrollView>
  );
}

function NoMatches({ filter, query, workspace, hidden }: { filter: InboxFilter; query: string; workspace: WorkspaceChoice; hidden: number }) {
  const setFilter = useInboxPrefs((s) => s.setFilter);
  const setShow = useInboxPrefs((s) => s.setShow);
  const pickWorkspace = useInboxPrefs((s) => s.pickWorkspace);
  const sidebar = useSidebar();
  if (query.trim())
    return (
      <EmptyState
        className="py-16"
        icon={Icons.SearchX}
        title={`Nothing matches “${query.trim()}”`}
        message={filter === "all" ? "Search looks at titles, spaces, tabs and folders." : `Only ${FILTER_LABEL[filter].toLowerCase()} agents are searched.`}
        action={filter === "all" ? undefined : { label: "Search all agents", onPress: () => setFilter("all") }}
      />
    );
  if (filter === "all" && hidden > 0)
    return (
      <EmptyState
        className="py-16"
        icon={Icons.EyeOff}
        title={`${hidden} ${hidden === 1 ? "agent is" : "agents are"} hidden`}
        message="List options hide idle agents or low-priority spaces."
        action={{
          label: "Show them",
          onPress: () => {
            setShow("idle", true);
            setShow("lowPriority", true);
          },
        }}
      />
    );
  if (filter === "all" && workspace !== "both")
    return (
      <EmptyState
        className="py-16"
        icon={Icons.Inbox}
        title={`No agents in ${WORKSPACE_LABEL[workspace]}`}
        message="Agents in the other workspace are a tap away."
        action={{ label: `Show ${WORKSPACE_LABEL[workspace === "default" ? "personal" : "default"]}`, onPress: () => pickWorkspace(sidebar, workspace === "default" ? "personal" : "default") }}
      />
    );
  return (
    <EmptyState
      className="py-16"
      icon={filter === "needs" ? Icons.CheckCircle : Icons.CheckCheck}
      title={filter === "needs" ? "Nothing needs you" : "All caught up"}
      message={filter === "needs" ? "No agent is waiting for an answer." : "Every agent has been read."}
      action={{ label: "Show all agents", onPress: () => setFilter("all") }}
    />
  );
}

/** Pull to refresh: reconnect now. The spinner stays until the link is up, at most 4 s. */
function Refresher(props: object) {
  const colors = useColors();
  const status = useConnectionStatus();
  const [refreshing, setRefreshing] = useState(false);
  const started = useRef(0);
  useEffect(() => {
    if (!refreshing) return;
    const done = () => setRefreshing(false);
    if (status.kind === "online" && Date.now() - started.current > 600) return done();
    const t = setTimeout(done, status.kind === "online" ? 600 : 4000);
    return () => clearTimeout(t);
  }, [refreshing, status.kind]);
  return (
    <RefreshControl
      {...props}
      refreshing={refreshing}
      onRefresh={() => {
        started.current = Date.now();
        setRefreshing(true);
        getConnection()?.reconnectNow();
      }}
      colors={[colors.accent]}
      tintColor={colors.accent}
      progressBackgroundColor={colors.surface}
    />
  );
}

// ------------------------------------------------------------------ section header, skeleton

const SECTION_TONE = { needs: "blocked", done: "done", working: "working", idle: "muted" } as const satisfies Record<SectionId, string>;

function SectionHeader({ section, title, count }: { section: SectionId; title: string; count: number }) {
  return (
    <View accessibilityRole="header" className="min-h-9 flex-row items-center gap-2 bg-screen px-4 pb-1 pt-3">
      <Text variant="label" weight="semibold" tone={SECTION_TONE[section]}>
        {title}
      </Text>
      <Text variant="label" tone="subtle" className="tabular-nums">
        {count}
      </Text>
      <View className="h-px flex-1 bg-separator" />
    </View>
  );
}

/** Loading rows in the shape of the space view: a header, then two-line rows under it. */
function SpaceSkeletonList({ avatars }: { avatars: boolean }) {
  return (
    <View accessibilityLabel="Loading agents" className="pt-1">
      <View className="flex-row gap-2 px-4 pb-1 pt-1.5">
        {[44, 96, 78].map((w, i) => (
          <Skeleton key={i} width={w} height={32} radius={16} />
        ))}
      </View>
      {[3, 2, 2].map((rows, g) => (
        <View key={g}>
          <View className="flex-row items-center pb-1 pt-3" style={{ paddingLeft: SPACE_ROW.gutter, gap: SPACE_ROW.gap }}>
            {avatars && <Skeleton width={SPACE_ROW.avatar} height={SPACE_ROW.avatar} radius={7} />}
            <Skeleton width={64 + ((g * 23) % 40)} height={13} />
          </View>
          {Array.from({ length: rows }, (_, i) => (
            <View key={i} className="flex-row py-1.5 pr-4" style={{ paddingLeft: textLeft(avatars) }}>
              <View className="flex-1 gap-2 pt-1.5">
                <View className="flex-row justify-between">
                  <Skeleton width={`${48 + (((g + 1) * (i + 2) * 13) % 30)}%`} height={13} />
                  <Skeleton width={22} height={10} />
                </View>
                <Skeleton width={`${60 + (((g + 2) * (i + 1) * 11) % 25)}%`} height={10} />
              </View>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function SkeletonList() {
  return (
    <View accessibilityLabel="Loading agents" className="pt-1">
      <View className="flex-row gap-2 px-4 pb-1 pt-1.5">
        {[44, 96, 78].map((w, i) => (
          <Skeleton key={i} width={w} height={32} radius={16} />
        ))}
      </View>
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-3">
        <Skeleton width={72} height={12} />
      </View>
      {Array.from({ length: 7 }, (_, i) => (
        <View key={i} className="flex-row gap-3 py-2.5 pr-4" style={{ paddingLeft: ROW.gutter }}>
          <Skeleton width={ROW.icon} height={ROW.icon} radius={10} />
          <View className="flex-1 gap-2 pt-1">
            <View className="flex-row justify-between">
              <Skeleton width={`${50 + ((i * 17) % 30)}%`} height={13} />
              <Skeleton width={22} height={10} />
            </View>
            <Skeleton width="28%" height={10} />
            <Skeleton width={`${65 + ((i * 11) % 25)}%`} height={11} />
          </View>
        </View>
      ))}
    </View>
  );
}
