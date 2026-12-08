// A row that swipes sideways to run an action, the way mail apps do: drag past the threshold
// (a haptic tick says so), let go, and the action runs while the row springs back. Each side has
// at most one action. Vertical drags fail the pan at once, so the list still scrolls.
import { type ReactNode } from "react";
import { View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { haptic } from "@/lib/haptics";
import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { Icon, Text, type IconComponent } from "@/ui";

export interface SwipeAction {
  icon: IconComponent;
  label: string;
  /** accent: a positive action (mark read); neutral: opens more. */
  tone: "accent" | "neutral";
  onTrigger: () => void;
}

const THRESHOLD = 84;
const MAX = 132;
const ACTIVE_X: [number, number] = [-14, 14];
const FAIL_Y: [number, number] = [-10, 10];
const SPRING = { damping: 24, stiffness: 320, mass: 0.7, overshootClamping: true };

function selectTick() {
  haptic("select");
}

export function SwipeRow({ left, right, children }: { left?: SwipeAction | null; right?: SwipeAction | null; children: ReactNode }) {
  const colors = useColors();
  const x = useSharedValue(0);
  const armed = useSharedValue(0);
  const hasLeft = !!left;
  const hasRight = !!right;
  const runLeft = left?.onTrigger;
  const runRight = right?.onTrigger;

  const pan = usePanGesture({
    enabled: hasLeft || hasRight,
    activeOffsetX: ACTIVE_X,
    failOffsetY: FAIL_Y,
    onUpdate: (e) => {
      const t = e.translationX;
      // Past the end there is nothing to reveal: a little give, then a wall.
      const lo = hasRight ? -MAX : -12;
      const hi = hasLeft ? MAX : 12;
      const v = t > hi ? hi + (t - hi) * 0.12 : t < lo ? lo + (t - lo) * 0.12 : t;
      x.value = v;
      const next = v >= THRESHOLD && hasLeft ? 1 : v <= -THRESHOLD && hasRight ? -1 : 0;
      if (next !== armed.value) {
        armed.value = next;
        if (next !== 0) scheduleOnRN(selectTick);
      }
    },
    onDeactivate: (e) => {
      const which = armed.value;
      armed.value = 0;
      x.value = withSpring(0, { ...SPRING, velocity: e.velocityX });
      if (e.canceled) return;
      if (which === 1 && runLeft) scheduleOnRN(runLeft);
      if (which === -1 && runRight) scheduleOnRN(runRight);
    },
    onFinalize: () => {
      if (armed.value !== 0) {
        armed.value = 0;
        x.value = withTiming(0, { duration: motion.base });
      }
    },
  });

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const leftStyle = useAnimatedStyle(() => ({ opacity: x.value > 1 ? 1 : 0 }));
  const rightStyle = useAnimatedStyle(() => ({ opacity: x.value < -1 ? 1 : 0 }));
  const leftTint = useAnimatedStyle(() => ({ opacity: withTiming(armed.value === 1 ? 1 : 0, { duration: motion.fast }) }));
  const rightTint = useAnimatedStyle(() => ({ opacity: withTiming(armed.value === -1 ? 1 : 0, { duration: motion.fast }) }));
  const leftIcon = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(x.value, [0, THRESHOLD], [0.6, 1], "clamp") }] }));
  const rightIcon = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(-x.value, [0, THRESHOLD], [0.6, 1], "clamp") }] }));

  return (
    <View>
      {left && (
        <Animated.View style={[{ position: "absolute", inset: 0, backgroundColor: colors["surface-2"] }, leftStyle]} pointerEvents="none">
          <ActionLabel action={left} side="left" iconStyle={leftIcon} on={false} />
          <Animated.View style={[{ position: "absolute", inset: 0, backgroundColor: tintOf(left, colors) }, leftTint]}>
            <ActionLabel action={left} side="left" iconStyle={leftIcon} on />
          </Animated.View>
        </Animated.View>
      )}
      {right && (
        <Animated.View style={[{ position: "absolute", inset: 0, backgroundColor: colors["surface-2"] }, rightStyle]} pointerEvents="none">
          <ActionLabel action={right} side="right" iconStyle={rightIcon} on={false} />
          <Animated.View style={[{ position: "absolute", inset: 0, backgroundColor: tintOf(right, colors) }, rightTint]}>
            <ActionLabel action={right} side="right" iconStyle={rightIcon} on />
          </Animated.View>
        </Animated.View>
      )}
      <GestureDetector gesture={pan}>
        <Animated.View style={rowStyle}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

function tintOf(a: SwipeAction, colors: ReturnType<typeof useColors>) {
  return a.tone === "accent" ? colors.accent : colors["surface-3"];
}

/** The icon and word under the row. `on`: drawn on the action's tint, once past the threshold. */
function ActionLabel({ action, side, iconStyle, on }: { action: SwipeAction; side: "left" | "right"; iconStyle: object; on: boolean }) {
  const accentOn = on && action.tone === "accent";
  return (
    <View className={side === "left" ? "absolute inset-y-0 left-0 items-center justify-center gap-1" : "absolute inset-y-0 right-0 items-center justify-center gap-1"} style={{ width: THRESHOLD }}>
      <Animated.View style={iconStyle}>
        <Icon icon={action.icon} size={20} tone={accentOn ? "accent-fg" : on ? "fg" : "fg-muted"} />
      </Animated.View>
      <Text variant="caption" weight="medium" tone={accentOn ? "on-accent" : on ? "default" : "muted"} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {action.label}
      </Text>
    </View>
  );
}
