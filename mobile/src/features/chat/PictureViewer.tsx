// A picture full screen on black: pinch or double-tap to zoom, drag to look around, swipe down
// (or the back button, or ✕) to close, swipe sideways or the side buttons for the next picture.
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { Modal, Pressable, View, useWindowDimensions } from "react-native";
import { GestureDetector, GestureHandlerRootView, useCompetingGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import type { PictureSource } from "@/client/connection";
import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { Icon, Icons, Text, type IconComponent } from "@/ui";

const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;

export function PictureViewer({ pictures, index, onClose }: { pictures: readonly (PictureSource | null)[]; index: number | null; onClose: () => void }) {
  const [at, setAt] = useState(index ?? 0);
  useEffect(() => {
    if (index !== null) setAt(index);
  }, [index]);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const count = pictures.length;
  const go = (d: number) => setAt((i) => Math.min(count - 1, Math.max(0, i + d)));

  return (
    <Modal visible={index !== null} animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.viewer }}>
        {index !== null && <ZoomablePicture key={at} source={pictures[at] ?? null} label={count > 1 ? `Picture ${at + 1} of ${count}` : "Picture"} onClose={onClose} onSwipe={go} />}
        <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 8, left: 8, right: 8, flexDirection: "row", alignItems: "center" }}>
          <ViewerButton icon={Icons.X} label="Close" onPress={onClose} />
          {count > 1 && (
            <Text variant="label" weight="medium" style={{ color: colors["viewer-fg"], flex: 1, textAlign: "center", marginRight: 44 }}>
              {at + 1} of {count}
            </Text>
          )}
        </View>
        {count > 1 && (
          <View pointerEvents="box-none" style={{ position: "absolute", top: "50%", left: 8, right: 8, marginTop: -22, flexDirection: "row", justifyContent: "space-between" }}>
            <ViewerButton icon={Icons.ChevronLeft} label="Previous picture" disabled={at === 0} onPress={() => go(-1)} />
            <ViewerButton icon={Icons.ChevronRight} label="Next picture" disabled={at === count - 1} onPress={() => go(1)} />
          </View>
        )}
      </GestureHandlerRootView>
    </Modal>
  );
}

function ViewerButton({ icon, label, onPress, disabled }: { icon: IconComponent; label: string; onPress: () => void; disabled?: boolean }) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors["viewer-control"], opacity: disabled ? 0.35 : 1 }}
    >
      <Icon icon={icon} size={20} tone="viewer-fg" />
    </Pressable>
  );
}

function ZoomablePicture({ source, label, onClose, onSwipe }: { source: PictureSource | null; label: string; onClose: () => void; onSwipe: (d: number) => void }) {
  const { width, height } = useWindowDimensions();
  const [failed, setFailed] = useState(!source);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useSharedValue({ scale: 1, x: 0, y: 0 });

  /** Keep the zoomed picture over the screen: no dragging it off past its edges. */
  const settle = (s: number) => {
    "worklet";
    const mx = (width * (s - 1)) / 2;
    const my = (height * (s - 1)) / 2;
    scale.value = withTiming(s, { duration: motion.base });
    x.value = withTiming(Math.min(mx, Math.max(-mx, x.value)), { duration: motion.base });
    y.value = withTiming(Math.min(my, Math.max(-my, y.value)), { duration: motion.base });
  };

  const pinch = usePinchGesture({
    onActivate: () => {
      start.value = { scale: scale.value, x: x.value, y: y.value };
    },
    onUpdate: (e) => {
      const s = Math.min(MAX_ZOOM, Math.max(0.8, start.value.scale * e.scale));
      // The point under the fingers stays under them.
      const fx = e.focalX - width / 2;
      const fy = e.focalY - height / 2;
      const k = s / start.value.scale;
      scale.value = s;
      x.value = fx - k * (fx - start.value.x);
      y.value = fy - k * (fy - start.value.y);
    },
    onDeactivate: () => {
      const s = Math.max(1, scale.value);
      if (s === 1) {
        x.value = withTiming(0, { duration: motion.base });
        y.value = withTiming(0, { duration: motion.base });
        scale.value = withTiming(1, { duration: motion.base });
      } else settle(s);
    },
  });

  const pan = usePanGesture({
    maxPointers: 1,
    onActivate: () => {
      start.value = { scale: scale.value, x: x.value, y: y.value };
    },
    onUpdate: (e) => {
      if (scale.value > 1) {
        x.value = start.value.x + e.translationX;
        y.value = start.value.y + e.translationY;
      } else if (e.translationY > 0 && Math.abs(e.translationY) > Math.abs(e.translationX)) y.value = e.translationY;
      else x.value = e.translationX / 3;
    },
    onDeactivate: (e) => {
      if (scale.value > 1) {
        settle(scale.value);
        return;
      }
      if (e.translationY > 120 || e.velocityY > 900) scheduleOnRN(onClose);
      else if (Math.abs(e.translationX) > 80 && Math.abs(e.translationX) > Math.abs(e.translationY)) scheduleOnRN(onSwipe, e.translationX < 0 ? 1 : -1);
      x.value = withTiming(0, { duration: motion.base });
      y.value = withTiming(0, { duration: motion.base });
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (e) => {
      if (scale.value > 1) {
        scale.value = withTiming(1, { duration: motion.base });
        x.value = withTiming(0, { duration: motion.base });
        y.value = withTiming(0, { duration: motion.base });
        return;
      }
      const fx = e.x - width / 2;
      const fy = e.y - height / 2;
      x.value = -fx * (DOUBLE_TAP_ZOOM - 1);
      y.value = -fy * (DOUBLE_TAP_ZOOM - 1);
      settle(DOUBLE_TAP_ZOOM);
    },
  });

  const gesture = useCompetingGestures(doubleTap, useSimultaneousGestures(pinch, pan));
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));

  if (failed)
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }} accessible accessibilityLabel={`${label}, couldn't load`}>
        <Icon icon={Icons.ImageOff} size={32} tone="viewer-fg" />
      </View>
    );
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[{ flex: 1 }, style]} accessible accessibilityRole="image" accessibilityLabel={label}>
        <Image source={source} style={{ flex: 1 }} contentFit="contain" transition={motion.fast} onError={() => setFailed(true)} />
      </Animated.View>
    </GestureDetector>
  );
}
