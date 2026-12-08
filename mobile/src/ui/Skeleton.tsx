import { useEffect } from "react";
import { View, type DimensionValue } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { useColors } from "@/theme/appearance";

/** A placeholder block that breathes while content loads. Give it the size of what it stands for. */
export function Skeleton({ width = "100%", height = 12, radius = 6 }: { width?: DimensionValue; height?: number; radius?: number }) {
  const colors = useColors();
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = withRepeat(withTiming(0.45, { duration: 800, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(o);
  }, [o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width, height, borderRadius: radius, backgroundColor: colors["surface-3"] }, style]} />;
}

/** The skeleton of a two-line list row (inbox, machines). Same height as the real row. */
export function SkeletonRow() {
  return (
    <View className="min-h-16 flex-row items-center gap-3 px-4 py-2.5">
      <Skeleton width={28} height={28} radius={14} />
      <View className="flex-1 gap-2">
        <Skeleton width="55%" height={13} />
        <Skeleton width="85%" height={11} />
      </View>
    </View>
  );
}
