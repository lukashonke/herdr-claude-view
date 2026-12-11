// The terminal's screen as monospace text, refreshed every second while visible (paused when the
// screen loses focus or the app goes to the background), with zoom (buttons and pinch), scrolling
// both ways, a key bar and a small message field. It is the whole view for agents without a chat
// (`chat: false`, or a session the bridge reports `unavailable`) and the fallback for dialogs the
// bridge can't read.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, Pressable, ScrollView, TextInput, View, type ScrollViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { runOnJS, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { KeyName, Screen as ScreenText } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { useConnection } from "@/state/connect";
import { useAgent, useAgentGone, useSession } from "@/state/hooks";
import { useColors, useTypeScale } from "@/theme/appearance";
import { fonts } from "@/theme/tokens";
import { AppBar, Banner, Icon, IconButton, Icons, Skeleton, StatusChip, Text } from "@/ui";
import { ChatIcons } from "../chat/chatIcons";
import { ConnectionBanner } from "../shell/ConnectionBanner";
import { PaneLead } from "../shell/paneLead";
import { usePane } from "../shell/pane";
import { SpaceBar, useSpaceTabs } from "../shell/SpaceBar";

const REFRESH_MS = 1000;
const ZOOM_MIN = 0.55;
const ZOOM_MAX = 2.2;
const ZOOM_STEP = 1.15;

type Key = { label: string; keys: KeyName[]; a11y: string; icon?: keyof typeof KEY_ICONS; danger?: boolean };

const KEY_ICONS = { up: Icons.ArrowUp, down: Icons.ArrowDown, left: ChatIcons.ArrowLeft, right: ChatIcons.ArrowRight, enter: ChatIcons.CornerDownLeft } as const;

const KEYS: Key[] = [
  { label: "esc", keys: ["esc"], a11y: "Escape" },
  { label: "enter", keys: ["enter"], a11y: "Enter", icon: "enter" },
  { label: "↑", keys: ["up"], a11y: "Up arrow", icon: "up" },
  { label: "↓", keys: ["down"], a11y: "Down arrow", icon: "down" },
  { label: "←", keys: ["left"], a11y: "Left arrow", icon: "left" },
  { label: "→", keys: ["right"], a11y: "Right arrow", icon: "right" },
  { label: "tab", keys: ["tab"], a11y: "Tab" },
  { label: "⇧tab", keys: ["shift+tab"], a11y: "Shift Tab" },
  { label: "1", keys: ["1"], a11y: "1" },
  { label: "2", keys: ["2"], a11y: "2" },
  { label: "3", keys: ["3"], a11y: "3" },
  { label: "y", keys: ["y"], a11y: "y" },
  { label: "n", keys: ["n"], a11y: "n" },
  { label: "^C", keys: ["ctrl+c"], a11y: "Control C", danger: true },
];
/** While a dialog waits, the option numbers come right after esc and enter, so a phone shows
 *  them without scrolling the bar (the chat sends people here for dialogs it can't read). */
const DIALOG_KEYS: Key[] = [...KEYS.slice(0, 2), ...KEYS.filter((k) => /^[123yn]$/.test(k.label)), ...KEYS.slice(2).filter((k) => !/^[123yn]$/.test(k.label))];

/**
 * `primary`: this is the agent's main view (no chat), so it leads with the back button to the
 * inbox on a phone and the list toggle on a wide screen, under its space's bar and tabs when the
 * space is known. Otherwise it was opened from the chat and always goes back.
 */
export function TerminalScreen({ terminal, primary, note }: { terminal: string; primary?: boolean; note?: string | null }) {
  const connection = useConnection();
  const pane = usePane();
  const agent = useAgent(terminal);
  const gone = useAgentGone(terminal);
  // An ended terminal leaves the agents list: its header keeps the name and place it last had.
  const lastAgent = useRef(agent);
  useEffect(() => {
    if (agent) lastAgent.current = agent;
  });
  const known = agent ?? lastAgent.current;
  const session = useSession(terminal);
  // The chat under this view lets its watch go after a while, and its meta then ages: the
  // inbox's state is live.
  const meta = session.metaFresh ? session.meta : null;
  const insets = useSafeAreaInsets();
  const colors = useColors();
  // The agent's own view (no chat) gets its space's bar and tabs; opened from a chat, the plain bar.
  const tabs = useSpaceTabs(terminal);
  const space = primary ? tabs : null;
  const type = useTypeScale();
  const [screen, setScreen] = useState<ScreenText | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [keyError, setKeyError] = useState<string | null>(null);

  useScreenFeed(terminal, setScreen, setError, !gone);

  // A terminal's live part is at the bottom (the input box, a dialog): open there, and follow it
  // unless the person scrolled up to read.
  const vertical = useRef<ScrollViewInstance>(null);
  const atEnd = useRef(true);
  const keepAtEnd = () => {
    if (atEnd.current) vertical.current?.scrollToEnd({ animated: false });
  };

  const fontSize = Math.round(type.code.size * zoom * 2) / 2;
  // Tight lines, so box-drawing characters join up the way they do in a terminal.
  const lineHeight = Math.round(fontSize * 1.22);
  const zoomBy = (k: number) => setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z * k)));

  const pinchStart = useRef(1);
  const pinch = Gesture.Pinch()
    .onStart(() => {
      runOnJS(beginPinch)();
    })
    .onUpdate((e) => {
      runOnJS(applyPinch)(e.scale);
    });
  function beginPinch() {
    pinchStart.current = zoom;
  }
  function applyPinch(scale: number) {
    const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pinchStart.current * scale));
    setZoom(Math.round(z * 20) / 20);
  }

  const press = async (k: Key) => {
    if (!connection) return;
    const go = async () => {
      haptic("tap");
      setKeyError(null);
      try {
        const r = await connection.keys(terminal, k.keys);
        if (!r.ok) {
          setKeyError(r.reason);
          haptic("error");
        }
      } catch (e) {
        setKeyError(e instanceof Error ? e.message : String(e));
        haptic("error");
      }
    };
    if (k.danger)
      Alert.alert("Send Ctrl+C?", "It stops what the program is doing. Pressed twice, it can quit the program.", [
        { text: "Cancel", style: "cancel" },
        { text: "Send", style: "destructive", onPress: go },
      ]);
    else go();
  };

  const kb = useReanimatedKeyboardAnimation();
  const bottomStyle = useAnimatedStyle(() => ({ height: Math.max(-kb.height.value, insets.bottom) }));
  const state = meta?.state ?? agent?.state ?? session.meta?.state ?? "unknown";
  const where = [known?.space, known?.tab].filter(Boolean).join(" · ");
  // An ended terminal with no last screen has nothing to zoom.
  const zoomButtons =
    gone && !screen ? undefined : (
      <View className="flex-row">
        <IconButton icon={ChatIcons.ZoomOut} label="Smaller text" disabled={zoom <= ZOOM_MIN} onPress={() => zoomBy(1 / ZOOM_STEP)} />
        <IconButton icon={ChatIcons.ZoomIn} label="Larger text" disabled={zoom >= ZOOM_MAX} onPress={() => zoomBy(ZOOM_STEP)} />
      </View>
    );

  return (
    <View className="flex-1 bg-screen">
      {space ? (
        <SpaceBar terminal={terminal} space={space} right={zoomButtons} />
      ) : (
        <AppBar
          // Opened from a chat: back to it (the first pane's stack, or the second pane's chat).
          back={pane.closeScreen}
          lead={primary ? <PaneLead terminal={terminal} /> : undefined}
          subtitle={
            <View className="min-w-0">
              <Text variant="headline" numberOfLines={1} ellipsizeMode="middle">
                {meta?.title || known?.title || session.meta?.title || terminal}
              </Text>
              <View className="mt-0.5 flex-row items-center gap-2">
                {!gone && <StatusChip state={state} size="sm" />}
                <Text variant="caption" tone="muted" numberOfLines={1} className="shrink">
                  {[primary ? known?.program : "Terminal", where].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </View>
          }
          right={zoomButtons}
        />
      )}
      <ConnectionBanner className="mx-4 mb-2" />
      {gone ? (
        <Banner tone="neutral" title="This terminal has ended" message={screen ? "It is no longer in Herdr. Below is the last screen it showed." : "It is no longer in Herdr, so there is no screen to show."} className="mx-4 mb-2" />
      ) : (
        <>
          {!!note && agent?.chat !== false && <Banner tone="neutral" title="No chat for this session" message={note} className="mx-4 mb-2" />}
          {error && <Banner tone="error" title="Could not read the screen" message={error} className="mx-4 mb-2" />}
        </>
      )}
      {gone && !screen ? (
        <View className="flex-1" />
      ) : (
      <GestureDetector gesture={pinch}>
        <View className="mx-3 mb-2 flex-1 overflow-hidden rounded-md border border-border bg-code-bg">
          {!screen ? (
            <View className="gap-2.5 p-4">
              {Array.from({ length: 10 }, (_, i) => (
                <Skeleton key={i} width={`${35 + ((i * 37) % 60)}%`} height={11} />
              ))}
            </View>
          ) : (
            <ScrollView
              ref={vertical}
              className="flex-1"
              contentContainerClassName="py-3"
              nestedScrollEnabled
              scrollEventThrottle={64}
              onScroll={(e) => {
                const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
                atEnd.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 24;
              }}
              onContentSizeChange={keepAtEnd}
              onLayout={keepAtEnd}
            >
              <ScrollView horizontal nestedScrollEnabled contentContainerClassName="px-3" showsHorizontalScrollIndicator={false}>
                <Text
                  selectable
                  accessibilityLabel="Terminal screen"
                  style={{ fontFamily: fonts.mono, fontSize, lineHeight, color: colors["code-fg"] }}
                  maxFontSizeMultiplier={1}
                >
                  {screen.text.replace(/\s+$/, "")}
                </Text>
              </ScrollView>
            </ScrollView>
          )}
        </View>
      </GestureDetector>
      )}
      {!!keyError && (
        <View className="mx-4 mb-1 flex-row items-center gap-2">
          <Icon icon={Icons.AlertCircle} size={14} tone="error-text" />
          <Text variant="label" tone="error" className="flex-1" numberOfLines={2}>
            {keyError}
          </Text>
        </View>
      )}
      {!gone && (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            contentContainerClassName="gap-1.5 px-3 py-1"
            className="grow-0"
            accessibilityLabel="Keys"
          >
            {(state === "blocked" ? DIALOG_KEYS : KEYS).map((k) => (
              <KeyCap key={k.label} k={k} onPress={() => press(k)} />
            ))}
          </ScrollView>
          <MessageField terminal={terminal} />
        </>
      )}
      <Animated.View style={bottomStyle} className="bg-screen" />
    </View>
  );
}

function KeyCap({ k, onPress }: { k: Key; onPress: () => void }) {
  const icon = k.icon ? KEY_ICONS[k.icon] : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={k.a11y}
      onPress={onPress}
      className={cn(
        "h-11 min-w-11 items-center justify-center rounded-md border px-3 active:bg-surface-3",
        k.danger ? "border-error/30 bg-error-soft" : "border-border bg-surface-2",
      )}
    >
      {icon ? (
        <Icon icon={icon} size={18} tone="fg" />
      ) : (
        <Text variant="label" mono weight="medium" tone={k.danger ? "error" : "default"}>
          {k.label}
        </Text>
      )}
    </Pressable>
  );
}

/** A one-line message to the terminal (the bridge's send rules apply): the text, then Enter. */
function MessageField({ terminal }: { terminal: string }) {
  const connection = useConnection();
  // A shell takes commands: no capital first letter, no autocorrect. An agent takes prose.
  const shell = useAgent(terminal)?.program === "shell";
  const colors = useColors();
  const type = useTypeScale();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The bridge holds a send while the person has an unsent draft in that terminal (up to a minute).
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(t);
  }, [busy]);
  // A second tap must not start a second send before React re-renders with `busy`.
  const inflight = useRef(false);
  const send = async () => {
    if (!connection || !text.trim() || busy || inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError(null);
    try {
      const g = await connection.send(terminal, text.trim());
      if (g.ok) {
        setText("");
        haptic("success");
      } else {
        setError(g.reason);
        haptic("warning");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      haptic("error");
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };
  const can = !!text.trim() && !busy && !!connection;
  return (
    <View className="gap-1 px-3 pb-2 pt-1.5">
      {(!!error || slow) && (
        <View className="min-h-7 flex-row items-center gap-2 px-1" accessibilityLiveRegion="polite">
          <Icon icon={error ? Icons.AlertCircle : Icons.Info} size={14} tone={error ? "error-text" : "fg-muted"} />
          <Text variant="label" tone={error ? "error" : "muted"} numberOfLines={3} className="flex-1">
            {error ?? "Waiting until the terminal is free to type into…"}
          </Text>
        </View>
      )}
      <View className="min-h-11 flex-row items-center rounded-[22px] border border-border bg-surface-2 pl-4 pr-1">
        <TextInput
          value={text}
          onChangeText={(t) => {
            setText(t);
            if (error) setError(null);
          }}
          placeholder="Type into the terminal"
          placeholderTextColor={colors["fg-subtle"]}
          selectionColor={colors.accent}
          cursorColor={colors.accent}
          returnKeyType="send"
          autoCapitalize={shell ? "none" : "sentences"}
          autoCorrect={!shell}
          spellCheck={!shell}
          onSubmitEditing={send}
          submitBehavior="submit"
          accessibilityLabel="Message to the terminal"
          maxFontSizeMultiplier={1.6}
          style={{ flex: 1, color: colors.fg, fontFamily: fonts.regular, fontSize: type.body.size, paddingVertical: 10 }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !can, busy }}
          disabled={!can}
          onPress={send}
          hitSlop={4}
          className={cn("size-9 items-center justify-center rounded-full", can || busy ? "bg-accent" : "bg-surface-3")}
        >
          {busy ? <ActivityIndicator size={16} color={colors["accent-fg"]} /> : <Icon icon={Icons.ArrowUp} size={18} tone={can ? "accent-fg" : "fg-subtle"} strokeWidth={2.4} />}
        </Pressable>
      </View>
    </View>
  );
}

/** Poll the screen every second while this view is focused and the app is in the foreground. */
function useScreenFeed(terminal: string, setScreen: (s: ScreenText) => void, setError: (e: string | null) => void, enabled: boolean) {
  const connection = useConnection();
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setForeground(s === "active"));
    return () => sub.remove();
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (!connection || !foreground || !enabled) return;
      let alive = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      // One request at a time: the next starts a second after the last one finished.
      const load = () =>
        connection.screen(terminal).then(
          (s) => {
            if (!alive) return;
            setScreen(s);
            setError(null);
          },
          (e) => alive && setError(e instanceof Error ? e.message : String(e)),
        ).finally(() => {
          if (alive) timer = setTimeout(load, REFRESH_MS);
        });
      load();
      return () => {
        alive = false;
        if (timer) clearTimeout(timer);
      };
    }, [connection, terminal, foreground, enabled, setScreen, setError]),
  );
}
