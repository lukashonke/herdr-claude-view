// The wide layout (>= 700 dp): the agent list on the left, the open agent beside it, and, when
// asked for, a second agent right of that (the second pane). The line right of the list resizes
// it and the toggle at the top left of the first pane puts it away, so the agents get the full
// width; the line between the two panes resizes them. Widths and hidden state are saved (inbox
// prefs, pane store). The list is only hidden while an agent is open: the empty pane has nothing
// to show without it. Two panes and the list share the window by the rules in panes.ts.
import { usePathname } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, View, type AccessibilityActionEvent } from "react-native";
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { useSafeAreaFrame } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { InboxPane } from "@/features/inbox/InboxScreen";
import { useInboxPrefs } from "@/features/inbox/prefs";
import { haptic } from "@/lib/haptics";
import { openAgent } from "@/navigation";
import { useAgents } from "@/state/hooks";
import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { useIsWide } from "@/ui";
import { ChatScreen } from "../chat/ChatScreen";
import { TerminalScreen } from "../screen/TerminalScreen";
import { clampListWidth, collapseProgress, dragListWidth, listWidthRange, releaseListWidth, stepListWidth } from "./listWidth";
import { ManageSheet } from "./ManageSheet";
import { NewSpaceSheet } from "./NewSpaceSheet";
import { NewTerminalSheet } from "./NewTerminalSheet";
import { SecondPaneProvider, useFirstTerminal } from "./pane";
import { useComputer, useListHidden, useRememberedCheck, useSecondShown } from "./paneLead";
import { usePanes } from "./paneStore";
import { afterFirstOpens, backStep, dragSecondWidth, listRoom, markOf, onPanes, PANE_MIN, paneLayout, releaseSplit, secondWidth, stepSplit, twoPanesFit } from "./panes";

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
  const split = usePanes((s) => s.split);
  const first = useFirstTerminal();
  const agentOpen = first !== null;
  const second = usePanes((s) => s.second);
  const two = useSecondShown();
  const hidden = useListHidden() !== null;
  // Every width of the frame from this render: opening or closing the second pane, folding or
  // hiding the list never draws a frame where one part has moved and another hasn't.
  const layout = paneLayout({ window, listHidden: hidden, two, listWidth: saved, split });
  // The widths a held line sets (also while one settles after a double tap); -1: the layout's.
  const listDrag = useSharedValue(-1);
  const secondDrag = useSharedValue(-1);
  const progress = useSharedValue(0);
  // Here, not in the line: a drag that hides the list takes its line away before it settles.
  const settleList = useSettle(listDrag);
  usePaneRules(first, two);

  // A pane put away while its line was held (or gliding) comes back at the layout's width: the
  // list hidden, or the window folded narrow (its line goes away mid-drag, and the drag never ends).
  const secondOpen = layout.second !== null;
  const listLine = wide && layout.listShown;
  useEffect(() => {
    if (!listLine) {
      listDrag.value = -1;
      progress.value = 0;
    }
  }, [listLine, listDrag, progress]);
  useEffect(() => {
    if (!secondOpen) secondDrag.value = -1;
  }, [secondOpen, secondDrag]);

  // Back on the list with nothing open (the open agent ended, or Back on a phone): the list is in
  // use again, so it stays when the next agent opens.
  useEffect(() => {
    if (listHidden && !agentOpen) setListHidden(false);
  }, [listHidden, agentOpen, setListHidden]);

  const listStyle = useAnimatedStyle(() => ({ ...held(listDrag.value), opacity: 1 - 0.6 * progress.value }));

  return (
    <View className="flex-1 flex-row bg-screen">
      {wide && (
        // Hidden, not unmounted: the list keeps its scroll position and search for when it returns.
        <Animated.View
          style={[{ width: layout.list, display: layout.listShown ? "flex" : "none" }, listStyle]}
          className="border-r border-border"
        >
          <InboxPane />
        </Animated.View>
      )}
      {listLine && <ListHandle drag={listDrag} settle={settleList} progress={progress} width={layout.list} room={listRoom(window, two)} agentOpen={agentOpen} />}
      <View className="flex-1">{children}</View>
      {layout.second !== null && second && (
        <SecondPane terminal={second.terminal} screen={second.screen} width={layout.second} area={window - (layout.listShown ? layout.list : 0)} window={window} drag={secondDrag} listDrag={listDrag} />
      )}
      <NewTerminalSheet />
      <NewSpaceSheet />
      <ManageSheet />
    </View>
  );
}

/**
 * The pane rules that hold whatever opens what (panes.ts): the first pane opening the second
 * pane's agent swaps them, the first pane emptying closes the second, Back closes the second
 * pane (its screen first), and a remembered second pane (a launch, an unfold, another
 * computer) shows again only beside the agent it was remembered with, the same agents still in
 * this computer's list (checkRemembered); a launch with the first pane free brings back both.
 */
function usePaneRules(first: string | null, two: boolean) {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const { byTerminal } = useAgents();
  const computer = useComputer();
  const checked = usePanes((s) => s.checked);
  const second = usePanes((s) => s.second);
  const verdict = useRememberedCheck();
  const before = useRef(first);

  useEffect(() => {
    const prev = before.current;
    before.current = first;
    if (prev === first) return;
    const { second: now, setSecond, setFirst, checked: sure } = usePanes.getState();
    // Unchecked, a remembered second pane only closes with the first pane; nothing else touches
    // it, so the check still sees what it was remembered beside.
    if (!sure) {
      if (prev && !first && now) setSecond(null);
      return;
    }
    const next = afterFirstOpens(prev, first, now);
    if (next !== now) setSecond(next);
    if (next && first) setFirst(first);
  }, [first]);

  // While both show: what the two agents are and where, for the check after a restart or an unfold.
  useEffect(() => {
    if (!two || !first || !second) return;
    const a = byTerminal[first];
    const b = byTerminal[second.terminal];
    if (a && b) usePanes.getState().remember(computer, markOf(a), markOf(b));
  }, [two, first, second, byTerminal, computer]);

  // Folded, or on another computer: the second pane is checked again before it shows.
  const roomForTwo = wide && twoPanesFit(window);
  const lastComputer = useRef(computer);
  useEffect(() => {
    if (!roomForTwo) usePanes.getState().setChecked(false);
  }, [roomForTwo]);
  useEffect(() => {
    if (lastComputer.current === computer) return;
    lastComputer.current = computer;
    usePanes.getState().setChecked(false);
  }, [computer]);

  // Registered after the navigator's own Back handling, so this runs first: leave Back to a page
  // that floats over the panes (Settings, a picture).
  const path = usePathname();
  const panesOnTop = useRef(true);
  panesOnTop.current = onPanes(path);
  useEffect(() => {
    if (!two) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!panesOnTop.current) return false;
      const { second: now, setSecond, setSecondScreen } = usePanes.getState();
      const step = backStep(now, true);
      if (step === "second-screen") setSecondScreen(false);
      else if (step === "second") setSecond(null);
      return step !== null;
    });
    return () => sub.remove();
  }, [two]);

  // The check, once there is room for two panes (folded, it waits for the unfold) and the list.
  useEffect(() => {
    if (checked || !roomForTwo || verdict === null) return;
    const saved = usePanes.getState();
    if (!saved.second) return;
    // Nothing returned: the persisted store's setters return a promise, and React would call it
    // as the effect's clean-up (it crashed the layout when the remembered agents were gone).
    if (verdict === "close") {
      saved.setSecond(null);
      return;
    }
    saved.setChecked(true);
    if (verdict === "restore" && saved.first) openAgent(saved.first, { wide: true, chat: true, replace: false });
  }, [checked, roomForTwo, verdict]);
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

/** A held line's width: min and max both at it (over the width React gives), or free (-1). A
 *  line never sets `width` itself: Reanimated lays its last values over every React commit, and a
 *  width kept there would win over the layout's. Free is "100%", not a big number: Android never
 *  applied a 100000 dp max, and the pane stayed held. */
function held(width: number) {
  "worklet";
  return width >= 0 ? { minWidth: width, maxWidth: width } : { minWidth: 0, maxWidth: "100%" as const };
}

/** Let go of a held line once React has drawn the width it was let go at (effects run after the
 *  commit), so no frame shows the old width in between. */
function useSettle(drag: SharedValue<number>): () => void {
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    if (settled) drag.value = -1;
  }, [settled, drag]);
  return () => setSettled((n) => n + 1);
}

/** Move a line from `from` to `to` (a double tap), then `done` saves it. */
function glide(drag: SharedValue<number>, from: number, to: number, done: () => void) {
  drag.value = from;
  drag.value = withTiming(to, { duration: motion.base }, (finished) => {
    if (finished) scheduleOnRN(done);
  });
}

/** A line's touch strip, in the row's flow right after the pane it ends: it follows that pane's
 *  edge in every frame, overlaps the next pane by its width and sits above it. */
const lineFlow = { width: HANDLE, marginRight: -HANDLE, zIndex: 1 } as const;

function ListHandle(props: { drag: SharedValue<number>; settle: () => void; progress: SharedValue<number>; width: number; room: number; agentOpen: boolean }) {
  const { drag, settle, progress, width, room, agentOpen } = props;
  const setListWidth = useInboxPrefs((s) => s.setListWidth);
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const start = useSharedValue(0);
  const raw = useSharedValue(0);
  const active = useSharedValue(0);
  const { min, max } = listWidthRange(room);

  const release = (at: number) => {
    const r = releaseListWidth(at, room);
    if (r.collapse && agentOpen) {
      haptic("select");
      setListHidden(true);
    } else setListWidth(r.collapse ? min : r.width);
    settle();
  };
  const reset = () => {
    haptic("tap");
    glide(drag, width, clampListWidth(null, room), () => {
      setListWidth(null);
      settle();
    });
  };

  const pan = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    hitSlop: { right: HANDLE_SLOP },
    onActivate: () => {
      start.value = drag.value >= 0 ? drag.value : width;
      raw.value = start.value;
      drag.value = start.value;
      active.value = withTiming(1, { duration: motion.fast });
    },
    onUpdate: (e) => {
      raw.value = start.value + e.translationX;
      drag.value = dragListWidth(raw.value, room);
      progress.value = collapseProgress(raw.value);
    },
    onDeactivate: () => {
      active.value = withTiming(0, { duration: motion.fast });
      progress.value = withTiming(0, { duration: motion.fast });
      scheduleOnRN(release, raw.value);
    },
  });
  const doubleTap = useTapGesture({ numberOfTaps: 2, hitSlop: { right: HANDLE_SLOP }, onActivate: () => scheduleOnRN(reset) });
  // Taken away while held or gliding, the line lets go: the list goes back to its saved width.
  useEffect(
    () => () => {
      drag.value = -1;
      progress.value = 0;
    },
    [drag, progress],
  );
  const gesture = useCompetingGestures(pan, doubleTap);

  const onAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName;
    if (name === "increment" || name === "decrement") setListWidth(stepListWidth(width, name === "increment" ? 1 : -1, room));
    else if (name === "reset") reset();
    else if (name === "hide") setListHidden(true);
  };

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="List width"
        accessibilityHint="Drag sideways to resize the list. Double tap to restore its width."
        accessibilityValue={{ min, max, now: width }}
        accessibilityActions={[
          { name: "increment", label: "Wider" },
          { name: "decrement", label: "Narrower" },
          { name: "reset", label: "Restore the default width" },
          ...(agentOpen ? [{ name: "hide", label: "Hide the list" }] : []),
        ]}
        onAccessibilityAction={onAction}
        style={lineFlow}
      >
        <LineGrip active={active} />
      </View>
    </GestureDetector>
  );
}

/**
 * The second pane: a complete agent page (space bar, tabs, chat or screen, composer) beside the
 * first, and the line between them. Its width is its share of what the list leaves (`area`;
 * `split`, halves by default), dragged like the list's line, double tap for halves. While the
 * list's line is held, it keeps its share of what the list leaves.
 */
function SecondPane(props: { terminal: string; screen: boolean; width: number; area: number; window: number; drag: SharedValue<number>; listDrag: SharedValue<number> }) {
  const { terminal, screen, width, area, window, drag, listDrag } = props;
  const split = usePanes((s) => s.split);
  const setSplit = usePanes((s) => s.setSplit);
  const share = useSharedValue(split ?? 0.5);
  const start = useSharedValue(0);
  const raw = useSharedValue(0);
  const active = useSharedValue(0);
  const settle = useSettle(drag);

  useEffect(() => {
    share.value = split ?? 0.5;
  }, [split, share]);

  const release = (at: number) => {
    setSplit(releaseSplit(at, area));
    settle();
  };
  const halves = () => {
    haptic("tap");
    glide(drag, width, secondWidth(null, area), () => {
      setSplit(null);
      settle();
    });
  };

  const pan = usePanGesture({
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    hitSlop: { right: HANDLE_SLOP },
    onActivate: () => {
      start.value = drag.value >= 0 ? drag.value : width;
      raw.value = start.value;
      drag.value = start.value;
      active.value = withTiming(1, { duration: motion.fast });
    },
    onUpdate: (e) => {
      // The line moves right: the second pane gets narrower.
      raw.value = start.value - e.translationX;
      drag.value = dragSecondWidth(raw.value, area);
    },
    onDeactivate: () => {
      active.value = withTiming(0, { duration: motion.fast });
      scheduleOnRN(release, raw.value);
    },
  });
  const doubleTap = useTapGesture({ numberOfTaps: 2, hitSlop: { right: HANDLE_SLOP }, onActivate: () => scheduleOnRN(halves) });
  const gesture = useCompetingGestures(pan, doubleTap);

  const paneStyle = useAnimatedStyle(() => held(drag.value >= 0 ? drag.value : listDrag.value >= 0 ? secondWidth(share.value, window - listDrag.value) : -1));

  const onAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName;
    if (name === "increment" || name === "decrement") setSplit(stepSplit(split, name === "increment" ? -1 : 1, area));
    else if (name === "reset") halves();
  };
  const firstShare = Math.round(((area - width) / area) * 100);

  return (
    <>
      <GestureDetector gesture={gesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Width of the two agents"
          accessibilityHint="Drag sideways to share the width between the two agents. Double tap for halves."
          accessibilityValue={{ min: PANE_MIN, max: area - PANE_MIN, now: area - width, text: `First agent ${firstShare} percent, second agent ${100 - firstShare} percent` }}
          accessibilityActions={[
            { name: "increment", label: "First agent wider" },
            { name: "decrement", label: "First agent narrower" },
            { name: "reset", label: "Halves" },
          ]}
          onAccessibilityAction={onAction}
          style={lineFlow}
        >
          <LineGrip active={active} />
        </View>
      </GestureDetector>
      <Animated.View style={[{ width }, paneStyle]} className="border-l border-border bg-screen">
        <SecondPaneProvider>
          {/* Keyed: nothing one agent's page remembers (marked read, scroll, a refused mark)
              carries over to the next one this pane shows. */}
          {screen ? <TerminalScreen key={`${terminal}:screen`} terminal={terminal} /> : <ChatScreen key={terminal} terminal={terminal} />}
        </SecondPaneProvider>
      </Animated.View>
    </>
  );
}
