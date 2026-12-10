// The wide layout (>= 700 dp): the agent list on the left, the open agent on the right. The list
// can be resized by dragging the line between the two, and put away with the toggle at the top
// left of the right pane, so the agent gets the full width. Width and hidden state are saved with
// the inbox prefs. The list is only hidden while an agent is open: the empty pane has nothing to
// show without it.
import { router, usePathname } from "expo-router";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { View, type AccessibilityActionEvent } from "react-native";
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaFrame } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { InboxPane } from "@/features/inbox/InboxScreen";
import { useInboxPrefs } from "@/features/inbox/prefs";
import { needYouElsewhere } from "@/features/inbox/spaceTabs";
import { haptic } from "@/lib/haptics";
import { useAgents } from "@/state/hooks";
import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { IconButton, Icons, Text, useIsWide } from "@/ui";
import { clampListWidth, collapseProgress, dragListWidth, listWidthRange, releaseListWidth, stepListWidth } from "./listWidth";

/** Where a drag on the line may start: only on the chat's side of it (its empty side padding),
 *  so a row's swipe starting at the list's right edge stays the row's. The line and its grip are
 *  drawn centered on the line all the same. */
const HANDLE = 12;
/** How far past the handle's view, into the chat, a drag may still start: 12 + 10 = 22 dp. */
const HANDLE_SLOP = 10;

/**
 * An agent (its chat or its screen) is open, so the list may be put away. Only the main stack's
 * routes count: Settings and Pair float over it on a wide screen, and the agent under them stays
 * open.
 */
export function useAgentOpen(): boolean {
  const path = usePathname();
  const open = useRef(path.startsWith("/t/"));
  if (path === "/" || path.startsWith("/t/")) open.current = path.startsWith("/t/");
  return open.current;
}

/** The list is put away: wide, the person hid it, and an agent is open. */
export function useListHidden(): boolean {
  const wide = useIsWide();
  const hidden = useInboxPrefs((s) => s.listHidden);
  const agentOpen = useAgentOpen();
  return wide && hidden && agentOpen;
}

/**
 * The main layout's frame. Narrow: just `children` (the stack). Wide: the list, the stack beside
 * it, and the drag handle on the line between them. The stack keeps its place in the tree either
 * way, so folding or unfolding never resets navigation.
 */
export function ListPaneFrame({ children }: { children: ReactNode }) {
  const wide = useIsWide();
  const window = useSafeAreaFrame().width;
  const saved = useInboxPrefs((s) => s.listWidth);
  const listHidden = useInboxPrefs((s) => s.listHidden);
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const agentOpen = useAgentOpen();
  const hidden = wide && listHidden && agentOpen;
  const width = useSharedValue(clampListWidth(saved, window));
  const progress = useSharedValue(0);

  // A saved width, a fold, unfold or rotation: settle within what the window allows.
  useEffect(() => {
    width.value = clampListWidth(saved, window);
  }, [saved, window, width]);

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
      <View className="flex-1">{children}</View>
      {wide && !hidden && <ListHandle width={width} progress={progress} window={window} agentOpen={agentOpen} />}
    </View>
  );
}

function ListHandle({ width, progress, window, agentOpen }: { width: { value: number }; progress: { value: number }; window: number; agentOpen: boolean }) {
  const colors = useColors();
  const saved = useInboxPrefs((s) => s.listWidth);
  const setListWidth = useInboxPrefs((s) => s.setListWidth);
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const start = useSharedValue(0);
  const raw = useSharedValue(0);
  const active = useSharedValue(0);
  const current = clampListWidth(saved, window);
  const { min, max } = listWidthRange(window);

  const release = (at: number) => {
    const r = releaseListWidth(at, window);
    if (r.collapse && agentOpen) {
      haptic("select");
      setListHidden(true);
      // Back to the last saved width when it returns.
      width.value = clampListWidth(saved, window);
    } else {
      const next = r.collapse ? min : r.width;
      width.value = next;
      setListWidth(next);
    }
  };
  const reset = () => {
    haptic("tap");
    width.value = withTiming(clampListWidth(null, window), { duration: motion.base });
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
      width.value = dragListWidth(raw.value, window);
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
  const lineStyle = useAnimatedStyle(() => ({ opacity: active.value }));
  const gripStyle = useAnimatedStyle(() => ({ height: 32 + 16 * active.value }));
  const gripColor = useAnimatedStyle(() => ({ opacity: 1 - active.value }));

  const onAction = (e: AccessibilityActionEvent) => {
    const name = e.nativeEvent.actionName;
    if (name === "increment" || name === "decrement") {
      const next = stepListWidth(current, name === "increment" ? 1 : -1, window);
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
        {/* While dragging, the line lights up in the accent color and the grip grows. Both are
            centered on the line, the view's left edge. */}
        <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: -1, width: 2, backgroundColor: colors.accent }, lineStyle]} />
        <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: -3, width: 6, justifyContent: "center" }}>
          <Animated.View style={[{ width: 6, borderRadius: 3, backgroundColor: colors.accent, overflow: "hidden" }, gripStyle]}>
            <Animated.View style={[{ flex: 1, backgroundColor: colors["border-strong"] }, gripColor]} />
          </Animated.View>
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

/**
 * Left of an open agent's header. Narrow: back to the list. Wide: shows or hides the list; while
 * hidden it carries the number of agents that need the person, except the one on screen.
 */
export function PaneLead({ terminal }: { terminal: string }) {
  const wide = useIsWide();
  if (!wide) return <IconButton icon={Icons.ChevronLeft} size={24} label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />;
  return <ListToggle terminal={terminal} />;
}

function ListToggle({ terminal }: { terminal: string }) {
  const hidden = useListHidden();
  const setListHidden = useInboxPrefs((s) => s.setListHidden);
  const { list } = useAgents();
  const waiting = useMemo(() => (hidden ? needYouElsewhere(list, terminal) : 0), [hidden, list, terminal]);
  const label = hidden ? `Show the list${waiting > 0 ? `, ${waiting} ${waiting === 1 ? "agent needs" : "agents need"} you` : ""}` : "Hide the list";
  return (
    <View>
      <IconButton icon={Icons.PanelLeft} label={label} tone={hidden ? "fg" : "fg-muted"} onPress={() => setListHidden(!hidden)} />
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
