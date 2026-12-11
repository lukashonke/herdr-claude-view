// A picture full screen on black: pinch or double-tap to zoom, drag to look around, swipe down
// (or the back button, or ✕) to close, swipe sideways or the side buttons for the next picture.
// The controls sit on a dark dim so they show over a white picture too.
// It is a screen of its own (src/app/picture.tsx) rather than a modal: Android draws a modal in a
// window of its own, whose status bar icons can't be made light.
import { Image } from "expo-image";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Pressable, View, useWindowDimensions } from "react-native";
import { GestureDetector, useCompetingGestures, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import type { PictureSource } from "@/client/connection";
import { createStore, useStore } from "zustand";

import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { Icon, Icons, Text, type IconComponent } from "@/ui";

const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;

/** The pictures the viewer shows; set by openPictures just before it navigates there. `from`: the
 *  chat it was opened from, while the viewer is on screen. */
const viewerState = createStore<{ pictures: readonly (PictureSource | null)[]; index: number; from: string | null }>(() => ({ pictures: [], index: 0, from: null }));

/** Show pictures full screen, starting at `index`. `from`: the chat (its ChatKey) they are in. */
export function openPictures(pictures: readonly (PictureSource | null)[], index: number, from: string) {
  viewerState.setState({ pictures, index, from });
  router.push("/picture");
}

/**
 * Whether the viewer is up over the chat `chat` (a ChatKey). That chat still counts as on screen
 * and keeps following its agent: the person only looks at a picture from it and comes straight
 * back, so letting the watch go (and the meta age) would only make the chat catch up on return.
 * Other chats (lower in the stack, or the other pane) are covered as usual.
 */
export function useViewerOpen(chat: string): boolean {
  return useStore(viewerState, (s) => s.from === chat);
}

/** The viewer as its own screen (route /picture), so the status bar can turn light over it. */
export function PictureViewer() {
  const { pictures, index } = useStore(viewerState);
  useEffect(() => () => viewerState.setState({ from: null }), []);
  const [at, setAt] = useState(index);
  // A tap on the picture hides the controls, the next shows them again.
  const [chrome, setChrome] = useState(true);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const count = pictures.length;
  const go = (d: number) => setAt((i) => Math.min(count - 1, Math.max(0, i + d)));
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));

  return (
    <View style={{ flex: 1, backgroundColor: colors.viewer }}>
      <StatusBar style="light" />
      {count > 0 && (
        <ZoomablePicture key={at} source={pictures[at] ?? null} label={count > 1 ? `Picture ${at + 1} of ${count}` : "Picture"} onClose={close} onSwipe={go} onTap={() => setChrome((c) => !c)} />
      )}
      {chrome && (
        <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 8, left: 8, right: 8, flexDirection: "row", alignItems: "center" }}>
          <ViewerButton icon={Icons.X} label="Close" onPress={close} />
          {count > 1 && (
            <View style={{ flex: 1, alignItems: "center", marginRight: 44 }}>
              <Text variant="label" weight="medium" style={{ color: colors["viewer-fg"], backgroundColor: colors.scrim, borderRadius: 12, overflow: "hidden", paddingHorizontal: 10, paddingVertical: 3 }}>
                {at + 1} of {count}
              </Text>
            </View>
          )}
        </View>
      )}
      {chrome && count > 1 && (
        <View pointerEvents="box-none" style={{ position: "absolute", top: "50%", left: 8, right: 8, marginTop: -22, flexDirection: "row", justifyContent: "space-between" }}>
          <ViewerButton icon={Icons.ChevronLeft} label="Previous picture" disabled={at === 0} onPress={() => go(-1)} />
          <ViewerButton icon={Icons.ChevronRight} label="Next picture" disabled={at === count - 1} onPress={() => go(1)} />
        </View>
      )}
    </View>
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
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.scrim, opacity: disabled ? 0.35 : 1 }}
    >
      <Icon icon={icon} size={20} tone="viewer-fg" />
    </Pressable>
  );
}

function ZoomablePicture({ source, label, onClose, onSwipe, onTap }: { source: PictureSource | null; label: string; onClose: () => void; onSwipe: (d: number) => void; onTap: () => void }) {
  const { width, height } = useWindowDimensions();
  const [failed, setFailed] = useState(!source);
  // The picture's size as shown at zoom 1 (fitted into the screen), once it has loaded.
  const fitted = useSharedValue({ w: width, h: height });
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useSharedValue({ scale: 1, x: 0, y: 0 });

  /** Keep the zoomed picture on the screen: an edge can't be dragged in past the screen's edge,
   *  and a side smaller than the screen stays centered. */
  const settle = (s: number) => {
    "worklet";
    const mx = Math.max(0, (fitted.value.w * s - width) / 2);
    const my = Math.max(0, (fitted.value.h * s - height) / 2);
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

  const tap = useTapGesture({ numberOfTaps: 1, onActivate: () => scheduleOnRN(onTap) });
  const gesture = useCompetingGestures(useExclusiveGestures(doubleTap, tap), useSimultaneousGestures(pinch, pan));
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
        <Image
          source={source}
          style={{ flex: 1 }}
          contentFit="contain"
          transition={motion.fast}
          onLoad={(e) => {
            const k = Math.min(width / e.source.width, height / e.source.height);
            if (Number.isFinite(k) && k > 0) fitted.value = { w: e.source.width * k, h: e.source.height * k };
          }}
          onError={() => setFailed(true)}
        />
      </Animated.View>
    </GestureDetector>
  );
}
