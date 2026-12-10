import { useEffect, useState, type ReactNode } from "react";
import { BackHandler, Modal, Pressable, View, useWindowDimensions } from "react-native";
import { GestureDetector, GestureHandlerRootView, usePanGesture } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";

import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { Text } from "./Text";

/**
 * A bottom sheet over a dimmed backdrop. Closes on backdrop tap, the back button, or a drag down.
 * It rides above the keyboard while one of its fields is focused.
 * On wide screens it floats centered with a max width instead of spanning the screen.
 */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const y = useSharedValue(height);
  const fade = useSharedValue(0);

  useEffect(() => {
    if (open) {
      setMounted(true);
      y.value = withTiming(0, { duration: motion.slow, easing: Easing.out(Easing.cubic) });
      fade.value = withTiming(1, { duration: motion.base });
    } else if (mounted) {
      fade.value = withTiming(0, { duration: motion.base });
      y.value = withTiming(height, { duration: motion.base, easing: Easing.in(Easing.cubic) }, (done) => {
        if (done) scheduleOnRN(setMounted, false);
      });
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [open, onClose]);

  const pan = usePanGesture({
    onUpdate: (e) => {
      y.value = Math.max(0, e.translationY);
    },
    onDeactivate: (e) => {
      if (e.translationY > 120 || e.velocityY > 900) scheduleOnRN(onClose);
      else y.value = withTiming(0, { duration: motion.base });
    },
  });

  // Above the keyboard when a field in the sheet has focus: the Modal's window doesn't resize for
  // it. The panel's own bottom space already covers the navigation bar under the keyboard.
  const kb = useReanimatedKeyboardAnimation();
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: y.value - Math.max(0, -kb.height.value - insets.bottom) }] }));
  const backdrop = useAnimatedStyle(() => ({ opacity: fade.value }));
  const wide = width >= 700;

  if (!mounted) return null;
  return (
    <Modal transparent visible statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[{ position: "absolute", inset: 0, backgroundColor: colors.backdrop }, backdrop]}>
          <Pressable accessibilityLabel="Close" style={{ flex: 1 }} onPress={onClose} />
        </Animated.View>
        <View style={{ flex: 1, justifyContent: "flex-end", alignItems: "center" }} pointerEvents="box-none">
          <Animated.View
            style={[
              {
                width: wide ? Math.min(560, width - 48) : "100%",
                maxHeight: height - insets.top - 24,
                backgroundColor: colors.surface,
                borderTopLeftRadius: 20,
                borderTopRightRadius: 20,
                borderBottomLeftRadius: wide ? 20 : 0,
                borderBottomRightRadius: wide ? 20 : 0,
                marginBottom: wide ? 24 + insets.bottom : 0,
                paddingBottom: wide ? 16 : insets.bottom + 16,
              },
              panel,
            ]}
          >
            <GestureDetector gesture={pan}>
              <View className="items-center pb-2 pt-2.5">
                <View className="h-1 w-9 rounded-full bg-border-strong" />
                {!!title && (
                  <Text variant="headline" className="mt-3 self-start px-5">
                    {title}
                  </Text>
                )}
              </View>
            </GestureDetector>
            <View className="px-5 pt-1">{children}</View>
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
