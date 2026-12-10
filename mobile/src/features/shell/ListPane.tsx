// The wide layout (>= 700 dp): the agent list on the left, the open agent beside it, and, when
// asked for, a second agent right of that (the second pane). The line right of the list resizes
// it and the toggle at the top left of the first pane puts it away, so the agents get the full
// width; the line between the two panes resizes them. Widths and hidden state are saved (inbox
// prefs, pane store). The list is only hidden while an agent is open: the empty pane has nothing
// to show without it. Two panes and the list share the window by the rules in panes.ts.
import { router } from "expo-router";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { BackHandler, View, type AccessibilityActionEvent } from "react-native";
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { useSafeAreaFrame } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { InboxPane } from "@/features/inbox/InboxScreen";
import { useInboxPrefs } from "@/features/inbox/prefs";
import { needYouElsewhere } from "@/features/inbox/spaceTabs";
import { haptic } from "@/lib/haptics";
import { openAgent } from "@/navigation";
import { useAgents } from "@/state/hooks";
import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { IconButton, Icons, Text, useIsWide } from "@/ui";
import { ChatScreen } from "../chat/ChatScreen";
import { TerminalScreen } from "../screen/TerminalScreen";
import { clampListWidth, collapseProgress, dragListWidth, listWidthRange, releaseListWidth, stepListWidth } from "./listWidth";
import { SecondPaneProvider, useFirstTerminal, usePane } from "./pane";
import { usePanes } from "./paneStore";
import { afterFirstOpens, backStep, dragSecondWidth, listFitsBesideTwo, listRoom, releaseSplit, restorePanes, secondWidth, stepSplit, twoPanesFit } from "./panes";

/** An agent (its chat or its screen) is open in the first pane, so the list may be put away. */
export function useAgentOpen(): boolean {
  return useFirstTerminal() !== null;
}

/** The second pane is on screen: wide enough for two, an agent beside an agent. */
export function useSecondShown(): boolean {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const second = usePanes((s) => s.second);
  const agentOpen = useAgentOpen();
  return wide && twoPanesFit(window) && !!second && agentOpen;
}

/** Why the list is put away, if it is: the person hid it, or two panes leave it no room. */
export function useListHidden(): "hidden" | "no-room" | null {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const hidden = useInboxPrefs((s) => s.listHidden);
  const agentOpen = useAgentOpen();
  const two = useSecondShown();
  if (!wide || !agentOpen) return null;
  if (two && !listFitsBesideTwo(window)) return "no-room";
  return hidden ? "hidden" : null;
}

/**
 * The main layout's frame. Narrow: just `children` (the stack). Wide: the list, the stack beside
 * it (the first pane), the second pane when open, and the drag lines between them. The stack keeps
 * its place in the tree either way, so folding or unfolding never resets navigation.
 */
export function ListPaneFrame({ children }: { children: ReactNode }) {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const saved = useInboxPrefs((s) => s.listWidth);
  const listHidden = useInboxPrefs((s) => s.listHidden);
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const first = useFirstTerminal();
  const agentOpen = first !== null;
  const second = usePanes((s) => s.second);
  const two = useSecondShown();
  const hidden = useListHidden() !== null;
  const room = listRoom(window, two);
  const width = useSharedValue(clampListWidth(saved, room));
  const shown = useSharedValue(wide && !hidden ? 1 : 0);
  const progress = useSharedValue(0);
  usePaneRules(first, two);

  // A saved width, a fold, unfold, rotation or the second pane: settle within what is left.
  useEffect(() => {
    width.value = clampListWidth(saved, room);
  }, [saved, room, width]);
  useEffect(() => {
    shown.value = wide && !hidden ? 1 : 0;
  }, [wide, hidden, shown]);

  // Back on the list with nothing open (the open agent ended, or Back on a phone): the list is in
  // use again, so it stays when the next agent opens.
  useEffect(() => {
    if (listHidden && !agentOpen) setListHidden(false);
  }, [listHidden, agentOpen, setListHidden]);

  const paneStyle = useAnimatedStyle(() => ({ width: width.value, opacity: 1 - 0.6 * progress.value }));

  return (
    <View className="flex-1 flex-row bg-screen">
      {wide && (
        // Hidden, not unmounted: the list keeps its scroll position and search for when it returns.
        <Animated.View style={[paneStyle, { display: hidden ? "none" : "flex" }]} className="border-r border-border">
          <InboxPane />
        </Animated.View>
      )}
      <View className="flex-1 flex-row">
        <View className="flex-1">{children}</View>
        {two && second && <SecondPane terminal={second.terminal} screen={second.screen} window={window} listWidth={width} listShown={shown} />}
      </View>
      {wide && !hidden && <ListHandle width={width} progress={progress} room={room} agentOpen={agentOpen} />}
    </View>
  );
}

/**
 * The pane rules that hold whatever opens what (panes.ts): the first pane opening the second
 * pane's agent swaps them, the first pane emptying closes the second, Back closes the second
 * pane (its screen first), and a wide launch brings back the two remembered agents.
 */
function usePaneRules(first: string | null, two: boolean) {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const { byTerminal, received } = useAgents();
  const before = useRef(first);

  useEffect(() => {
    const prev = before.current;
    before.current = first;
    if (prev === first) return;
    const { second, setSecond, setFirst } = usePanes.getState();
    const next = afterFirstOpens(prev, first, second);
    if (next !== second) setSecond(next);
    if (next && first) setFirst(first);
  }, [first]);

  // Keep the first pane's agent with the second pane, for a restart.
  const second = usePanes((s) => s.second);
  useEffect(() => {
    if (second && first) usePanes.getState().setFirst(first);
  }, [second, first]);

  useEffect(() => {
    if (!two) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const { second: now, setSecond, setSecondScreen } = usePanes.getState();
      const step = backStep(now, true);
      if (step === "second-screen") setSecondScreen(false);
      else if (step === "second") setSecond(null);
      return step !== null;
    });
    return () => sub.remove();
  }, [two]);

  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !received) return;
    restored.current = true;
    const saved = usePanes.getState();
    // Folded: keep it for when the phone opens.
    if (!saved.second || !wide || !twoPanesFit(window)) return;
    const plan = restorePanes(saved, (t) => !!byTerminal[t], first);
    if (!plan) return saved.setSecond(null);
    if (first !== plan.first) openAgent(plan.first, { wide: true, chat: true, replace: first !== null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [received]);
}

/** Where a drag on a line may start: only right of it (the list's line: the agent's empty side
 *  padding, so a row's swipe starting at the list's right edge stays the row's; the panes' line:
 *  the same rule, so both lines behave alike). The line and grip are drawn centered on the line. */
const HANDLE = 12;
/** How far past the handle's view a drag may still start: 12 + 10 = 22 dp. */
const HANDLE_SLOP = 10;

/** A line's look: lit in the accent color with a taller grip while dragged (`active` 0 to 1). */
function LineGrip({ active }: { active: SharedValue<number> }) {
  const colors = useColors();
  const lineStyle = useAnimatedStyle(() => ({ opacity: active.value }));
  const gripStyle = useAnimatedStyle(() => ({ height: 32 + 16 * active.value }));
  const gripColor = useAnimatedStyle(() => ({ opacity: 1 - active.value }));
  return (
    <>
      <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: -1, width: 2, backgroundColor: colors.accent }, lineStyle]} />
      <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: -3, width: 6, justifyContent: "center" }}>
        <Animated.View style={[{ width: 6, borderRadius: 3, backgroundColor: colors.accent, overflow: "hidden" }, gripStyle]}>
          <Animated.View style={[{ flex: 1, backgroundColor: colors["border-strong"] }, gripColor]} />
        </Animated.View>
      </View>
    </>
  );
}

function ListHandle({ width, progress, room, agentOpen }: { width: SharedValue<number>; progress: SharedValue<number>; room: number; agentOpen: boolean }) {
  const saved = useInboxPrefs((s) => s.listWidth);
  const setListWidth = useInboxPrefs((s) => s.setListWidth);
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const start = useSharedValue(0);
  const raw = useSharedValue(0);
  const active = useSharedValue(0);
  const current = clampListWidth(saved, room);
  const { min, max } = listWidthRange(room);

  const release = (at: number) => {
    const r = releaseListWidth(at, room);
    if (r.collapse && agentOpen) {
      haptic("select");
      setListHidden(true);
      // Back to the last saved width when it returns.
      width.value = clampListWidth(saved, room);
    } else {
      const next = r.collapse ? min : r.width;
      width.value = next;
      setListWidth(next);
    }
  };
  const reset = () => {
    haptic("tap");
    width.value = withTiming(clampListWidth(null, room), { duration: motion.base });
    setListWidth(null);
  };

  const pan = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    hitSlop: { right: HANDLE_SLOP },
    onActivate: () => {
      start.value = width.value;
      raw.value = width.value;
      active.value = withTiming(1, { duration: motion.fast });
    },
    onUpdate: (e) => {
      raw.value = start.value + e.translationX;
      width.value = dragListWidth(raw.value, room);
      progress.value = collapseProgress(raw.value);
    },
    onDeactivate: () => {
      active.value = withTiming(0, { duration: motion.fast });
      progress.value = withTiming(0, { duration: motion.fast });
      scheduleOnRN(release, raw.value);
    },
  });
  const doubleTap = useTapGesture({ numberOfTaps: 2, hitSlop: { right: HANDLE_SLOP }, onActivate: () => scheduleOnRN(reset) });
  const gesture = useCompetingGestures(pan, doubleTap);
  const handleStyle = useAnimatedStyle(() => ({ left: width.value }));

  const onAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName;
    if (name === "increment" || name === "decrement") {
      const next = stepListWidth(current, name === "increment" ? 1 : -1, room);
      width.value = next;
      setListWidth(next);
    } else if (name === "reset") reset();
    else if (name === "hide") setListHidden(true);
  };

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="List width"
        accessibilityHint="Drag sideways to resize the list. Double tap to restore its width."
        accessibilityValue={{ min, max, now: current }}
        accessibilityActions={[
          { name: "increment", label: "Wider" },
          { name: "decrement", label: "Narrower" },
          { name: "reset", label: "Restore the default width" },
          ...(agentOpen ? [{ name: "hide", label: "Hide the list" }] : []),
        ]}
        onAccessibilityAction={onAction}
        style={[{ position: "absolute", top: 0, bottom: 0, width: HANDLE }, handleStyle]}
      >
        <LineGrip active={active} />
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * The second pane: a complete agent page (space bar, tabs, chat or screen, composer) beside the
 * first, and the line between them. Its width is its share of what the list leaves (`split`,
 * halves by default), dragged like the list's line, double tap for halves.
 */
function SecondPane({ terminal, screen, window, listWidth, listShown }: { terminal: string; screen: boolean; window: number; listWidth: SharedValue<number>; listShown: SharedValue<number> }) {
  const split = usePanes((s) => s.split);
  const setSplit = usePanes((s) => s.setSplit);
  const share = useSharedValue(split ?? 0.5);
  const drag = useSharedValue(-1);
  const start = useSharedValue(0);
  const raw = useSharedValue(0);
  const active = useSharedValue(0);
  const area = useDerivedValue(() => window - (listShown.value ? listWidth.value : 0));
  const width = useDerivedValue(() => (drag.value >= 0 ? drag.value : secondWidth(share.value, area.value)));

  useEffect(() => {
    share.value = split ?? 0.5;
  }, [split, share]);

  const release = (at: number, of: number) => setSplit(releaseSplit(at, of));
  const halves = () => {
    haptic("tap");
    share.value = withTiming(0.5, { duration: motion.base });
    setSplit(null);
  };

  const pan = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    hitSlop: { right: HANDLE_SLOP },
    onActivate: () => {
      start.value = width.value;
      raw.value = width.value;
      drag.value = width.value;
      active.value = withTiming(1, { duration: motion.fast });
    },
    onUpdate: (e) => {
      // The line moves right: the second pane gets narrower.
      raw.value = start.value - e.translationX;
      drag.value = dragSecondWidth(raw.value, area.value);
    },
    onDeactivate: () => {
      active.value = withTiming(0, { duration: motion.fast });
      share.value = releaseSplit(raw.value, area.value);
      drag.value = -1;
      scheduleOnRN(release, raw.value, area.value);
    },
  });
  const doubleTap = useTapGesture({ numberOfTaps: 2, hitSlop: { right: HANDLE_SLOP }, onActivate: () => scheduleOnRN(halves) });
  const gesture = useCompetingGestures(pan, doubleTap);

  const paneStyle = useAnimatedStyle(() => ({ width: width.value }));
  const lineStyle = useAnimatedStyle(() => ({ left: area.value - width.value }));

  const onAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName;
    const of = area.value;
    if (name === "increment" || name === "decrement") setSplit(stepSplit(split, name === "increment" ? -1 : 1, of));
    else if (name === "reset") halves();
  };

  return (
    <>
      <Animated.View style={paneStyle} className="border-l border-border bg-screen">
        <SecondPaneProvider>
          {/* Keyed: nothing one agent's page remembers (marked read, scroll, a refused mark)
              carries over to the next one this pane shows. */}
          {screen ? <TerminalScreen key={`${terminal}:screen`} terminal={terminal} /> : <ChatScreen key={terminal} terminal={terminal} />}
        </SecondPaneProvider>
      </Animated.View>
      <GestureDetector gesture={gesture}>
        <Animated.View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Width of the two agents"
          accessibilityHint="Drag sideways to share the width between the two agents. Double tap for halves."
          accessibilityActions={[
            { name: "increment", label: "First agent wider" },
            { name: "decrement", label: "First agent narrower" },
            { name: "reset", label: "Halves" },
          ]}
          onAccessibilityAction={onAction}
          style={[{ position: "absolute", top: 0, bottom: 0, width: HANDLE }, lineStyle]}
        >
          <LineGrip active={active} />
        </Animated.View>
      </GestureDetector>
    </>
  );
}

/**
 * Left of an open agent's header. In the second pane: close the pane. Narrow: back to the list.
 * Wide: shows or hides the list; while hidden it carries the number of agents that need the
 * person, except those on screen.
 */
export function PaneLead({ terminal }: { terminal: string }) {
  const wide = useIsWide();
  const pane = usePane().pane;
  if (pane === "second") return <IconButton icon={Icons.X} label="Close this agent" onPress={() => usePanes.getState().setSecond(null)} />;
  if (!wide) return <IconButton icon={Icons.ChevronLeft} size={24} label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />;
  return <ListToggle terminal={terminal} />;
}

function ListToggle({ terminal }: { terminal: string }) {
  const why = useListHidden();
  const hidden = why !== null;
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const second = usePanes((s) => s.second?.terminal);
  const { list } = useAgents();
  const waiting = useMemo(() => (hidden ? needYouElsewhere(list, terminal, second) : 0), [hidden, list, terminal, second]);
  const label = hidden ? `Show the list${waiting > 0 ? `, ${waiting} ${waiting === 1 ? "agent needs" : "agents need"} you` : ""}` : "Hide the list";
  const toggle = () => {
    if (!hidden) return setListHidden(true);
    // Two agents leave the list no room: it comes back in the second agent's place.
    if (why === "no-room") usePanes.getState().setSecond(null);
    setListHidden(false);
  };
  return (
    <View>
      <IconButton
        icon={Icons.PanelLeft}
        label={label}
        hint={why === "no-room" ? "Closes the agent on the right" : undefined}
        tone={hidden ? "fg" : "fg-muted"}
        onPress={toggle}
      />
      {waiting > 0 && (
        <View pointerEvents="none" className="absolute right-0.5 top-1 h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-screen bg-blocked px-1">
          <Text variant="micro" weight="semibold" tone="on-blocked" maxFontSizeMultiplier={1.2} className="tabular-nums">
            {waiting > 99 ? "99+" : waiting}
          </Text>
        </View>
      )}
    </View>
  );
}
