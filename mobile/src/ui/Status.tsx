import { useEffect } from "react";
import { View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import type { AgentState } from "@/client/protocol";
import { cn } from "@/lib/cn";
import { useColors } from "@/theme/appearance";
import type { Palette } from "@/theme/tokens";
import { Text, type TextTone } from "./Text";

type Kind = "working" | "done" | "blocked" | "error" | "idle";

const KIND: Record<AgentState, Kind> = {
  working: "working",
  done: "done",
  blocked: "blocked",
  error: "error",
  idle: "idle",
  unknown: "idle",
};

export const STATE_LABEL: Record<AgentState, string> = {
  working: "Working",
  done: "Done",
  blocked: "Needs you",
  error: "Error",
  idle: "Idle",
  unknown: "Unknown",
};

const SOFT: Record<Kind, string> = {
  working: "bg-working-soft",
  done: "bg-done-soft",
  blocked: "bg-blocked-soft",
  error: "bg-error-soft",
  idle: "bg-idle-soft",
};

/** A state dot. The working dot breathes (opacity only, so nothing around it moves). */
export function StatusDot({ state, size = 8 }: { state: AgentState; size?: number }) {
  const kind = KIND[state];
  const color = useColors()[kind as keyof Palette];
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (kind === "working") opacity.value = withRepeat(withTiming(0.35, { duration: 900, easing: Easing.inOut(Easing.quad) }), -1, true);
    else {
      cancelAnimation(opacity);
      opacity.value = 1;
    }
    return () => cancelAnimation(opacity);
  }, [kind, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }, style]} />;
}

/** The agent-state pill: dot + label on the state's tint. */
export function StatusChip({ state, label, size = "md", className }: { state: AgentState; label?: string; size?: "sm" | "md"; className?: string }) {
  const kind = KIND[state];
  return (
    <View className={cn("flex-row items-center self-start rounded-full", size === "md" ? "h-7 gap-1.5 px-2.5" : "h-5 gap-1 px-2", SOFT[kind], className)}>
      <StatusDot state={state} size={size === "md" ? 7 : 6} />
      <Text variant={size === "md" ? "label" : "caption"} weight="medium" tone={kind as TextTone} numberOfLines={1}>
        {label ?? STATE_LABEL[state]}
      </Text>
    </View>
  );
}
