// The update's place in Settings → About: one row that says where the update stands and offers
// the next step. Quiet by design: no dialog, no banner; the Settings button's dot points here.
import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, ActivityIndicator, View } from "react-native";

import { spokenTime } from "@/lib/time";
import { useColors } from "@/theme/appearance";
import { Button, Icon, Icons, Text, type IconTone } from "@/ui";
import type { IconComponent } from "@/ui/icons";
import { announces, sizeText, type UpdateState } from "./model";
import { allowInstalls, cancelUpdate, checkForUpdate, downloadUpdate, installUpdate, useUpdate } from "./runtime";

const ANNOUNCE_AFTER_MS = 400;

/** The row for the current update state, or null when there is nothing to say. */
export function UpdateRow({ computer }: { computer: string }) {
  const state = useUpdate((s) => s.state);
  const demo = useUpdate((s) => s.demo);
  const view = describe(state, computer, demo);
  // Say the new state when the phase changes (download started, finished, failed, …), once it has
  // held for a moment, so a phase that passes at once (ready → permission) isn't spoken and cut off.
  // The download's "x MB of y MB" is not announced step by step; it is read when the row is focused.
  const spoken = useRef<UpdateState["phase"] | null>(null);
  useEffect(() => {
    const prev = spoken.current;
    spoken.current = state.phase;
    if (!view || !announces(prev, state.phase)) return;
    const detail = state.phase === "downloading" ? "" : view.subtitle;
    const text = detail ? `${view.title.replace(/[.…]$/, "")}. ${detail}` : view.title;
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(text), ANNOUNCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [state.phase]); // only the phase decides; `view` follows from it
  if (!view) return null;
  return <UpdateRowView {...view} progress={state.phase === "downloading" ? state.received / Math.max(1, state.total) : undefined} />;
}

interface RowView {
  title: string;
  subtitle?: string;
  icon?: IconComponent;
  tone?: IconTone;
  busy?: boolean;
  accent?: boolean;
  actions?: { label: string; onPress: () => void; primary?: boolean }[];
}

function describe(s: UpdateState, computer: string, demo: boolean): RowView | null {
  switch (s.phase) {
    case "idle":
    case "unsupported":
      return null;
    case "checking":
      return { title: "Checking for updates…", busy: true };
    case "checkFailed":
      return { title: "Couldn't check for updates", subtitle: s.reason, icon: Icons.AlertCircle, tone: "fg-muted", actions: [{ label: "Try again", onPress: () => void checkForUpdate() }] };
    case "none":
      return {
        title: "No update on this computer",
        subtitle: `${computer} has no app build to offer. Checked ${spokenTime(s.checkedAt)}.`,
        icon: Icons.CheckCircle,
        tone: "fg-muted",
        actions: [{ label: "Check again", onPress: () => void checkForUpdate() }],
      };
    case "current":
      return { title: "Up to date", subtitle: `Checked ${spokenTime(s.checkedAt)}`, icon: Icons.CheckCircle, tone: "done-text", actions: [{ label: "Check again", onPress: () => void checkForUpdate() }] };
    case "available":
      return {
        title: `Update to ${s.build.version}`,
        subtitle: `${sizeText(s.build.bytes)} from ${computer}`,
        icon: Icons.Download,
        tone: "accent-text",
        accent: true,
        actions: [{ label: "Download and install", onPress: () => void downloadUpdate(), primary: true }],
      };
    case "downloading":
      return {
        title: `Downloading ${s.build.version}`,
        subtitle: `${sizeText(s.received)} of ${sizeText(s.total)}`,
        icon: Icons.Download,
        tone: "accent-text",
        actions: [{ label: "Cancel", onPress: () => cancelUpdate() }],
      };
    case "verifying":
      return { title: "Checking the download…", subtitle: "Making sure it matches the computer's build", busy: true };
    case "downloadFailed":
      return { title: "The download failed", subtitle: s.reason, icon: Icons.AlertCircle, tone: "error-text", actions: [{ label: "Try again", onPress: () => void downloadUpdate(), primary: true }] };
    case "mismatch":
      return {
        title: "The download was damaged",
        subtitle: "It didn't match the build on the computer, so it was deleted.",
        icon: Icons.AlertTriangle,
        tone: "error-text",
        actions: [{ label: "Download again", onPress: () => void downloadUpdate(), primary: true }],
      };
    case "permission":
      return {
        title: "Allow Herdr Chat to install apps",
        subtitle: "Android asks once: turn on “Allow from this source”, then come back. The update installs right after.",
        icon: Icons.ShieldCheck,
        tone: "accent-text",
        accent: true,
        actions: [{ label: "Open Android settings", onPress: () => void allowInstalls(), primary: true }],
      };
    case "installing":
      return demo
        ? { title: `Installing ${s.build.version}`, subtitle: "In the demo nothing is installed. On a computer, Android's installer opens here.", busy: true }
        : { title: `Installing ${s.build.version}`, subtitle: "Tap Update in Android's installer, then Open. The app closes while it installs and keeps your computers.", busy: true };
    case "ready":
      return {
        title: `Install ${s.build.version}`,
        subtitle: "Downloaded and checked",
        icon: Icons.Download,
        tone: "accent-text",
        accent: true,
        actions: [{ label: "Install", onPress: () => void installUpdate(), primary: true }],
      };
  }
}

export function UpdateRowView({ title, subtitle, icon, tone = "fg-muted", busy, accent, actions, progress }: RowView & { progress?: number }) {
  const colors = useColors();
  let leading: ReactNode = null;
  if (busy) leading = <ActivityIndicator size="small" color={colors["fg-muted"]} />;
  else if (icon) leading = <Icon icon={icon} tone={tone} />;
  return (
    <View className="flex-row gap-3 px-4 py-3">
      <View className="w-7 items-center pt-0.5">{leading}</View>
      <View className="min-w-0 flex-1 gap-2">
        <View>
          <Text weight="medium" tone={accent ? "accent" : "default"}>
            {title}
          </Text>
          {!!subtitle && (
            <Text variant="label" tone="muted">
              {subtitle}
            </Text>
          )}
        </View>
        {progress !== undefined && (
          <View
            className="h-1.5 overflow-hidden rounded-full bg-surface-3"
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
          >
            <View className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }} />
          </View>
        )}
        {!!actions?.length && (
          <View className="flex-row flex-wrap gap-2">
            {actions.map((a) => (
              <Button key={a.label} label={a.label} size="sm" variant={a.primary ? "primary" : "secondary"} onPress={a.onPress} />
            ))}
          </View>
        )}
      </View>
    </View>
  );
}
