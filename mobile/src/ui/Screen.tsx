import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cn } from "@/lib/cn";
import { IconButton } from "./IconButton";
import { Icons } from "./icons";
import { Text } from "./Text";

export interface AppBarProps {
  title?: string;
  subtitle?: ReactNode;
  /** Show a back button. `true` goes back in the stack; a function replaces that. */
  back?: boolean | (() => void);
  /** An icon button in the back button's place (the wide layout's list toggle). Wins over `back`. */
  lead?: ReactNode;
  /** Icon buttons on the right. */
  right?: ReactNode;
  /** A hairline under the bar (set when content scrolls under it). */
  elevated?: boolean;
  /** Pad for the status bar. Off inside a pane that is not at the top of the window. */
  topInset?: boolean;
}

/** The top bar: 56 dp under the status bar. Title left-aligned, actions right. */
export function AppBar({ title, subtitle, back, lead, right, elevated, topInset = true }: AppBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: topInset ? insets.top : 0 }} className={cn("bg-screen", elevated ? "border-b border-border" : "border-b border-transparent")}>
      <View className={cn("h-14 flex-row items-center gap-1", back || lead ? "pl-1" : "pl-4", right ? "pr-1" : "pr-4")}>
        {lead}
        {!lead && back && (
          <IconButton
            icon={Icons.ChevronLeft}
            size={24}
            label="Back"
            onPress={typeof back === "function" ? back : () => (router.canGoBack() ? router.back() : router.replace("/"))}
          />
        )}
        <View className="min-w-0 flex-1 justify-center">
          {!!title && (
            <Text variant="headline" numberOfLines={1}>
              {title}
            </Text>
          )}
          {typeof subtitle === "string" ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : (
            subtitle
          )}
        </View>
        {right && <View className="flex-row items-center">{right}</View>}
      </View>
    </View>
  );
}

export interface ScreenProps extends Omit<AppBarProps, "elevated"> {
  children: ReactNode;
  /** Wrap the content in a ScrollView (forms, settings). Lists bring their own scrolling. */
  scroll?: boolean;
  scrollProps?: ScrollViewProps;
  /** Pinned under the content, above the home indicator (a composer, a primary button). */
  footer?: ReactNode;
  /** Hide the app bar (the screen draws its own). */
  bare?: boolean;
  contentClassName?: string;
}

/** Page scaffold: background, app bar, safe areas. Every route renders one. */
export function Screen({ children, scroll, scrollProps, footer, bare, contentClassName, ...bar }: ScreenProps) {
  const insets = useSafeAreaInsets();
  const [elevated, setElevated] = useState(false);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = e.nativeEvent.contentOffset.y > 2;
    if (next !== elevated) setElevated(next);
    scrollProps?.onScroll?.(e);
  };
  const bottom = footer ? 0 : insets.bottom;
  return (
    <View className="flex-1 bg-screen">
      {!bare && <AppBar {...bar} elevated={elevated} />}
      {scroll ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={32}
          {...scrollProps}
          onScroll={onScroll}
          contentContainerStyle={{ paddingBottom: bottom + 24 }}
          contentContainerClassName={cn("px-4 pt-2", contentClassName)}
        >
          {children}
        </ScrollView>
      ) : (
        <View className={cn("flex-1", contentClassName)} style={{ paddingBottom: bottom }}>
          {children}
        </View>
      )}
      {footer && <View style={{ paddingBottom: insets.bottom }}>{footer}</View>}
    </View>
  );
}
