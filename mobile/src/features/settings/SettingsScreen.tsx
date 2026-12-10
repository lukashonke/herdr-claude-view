// Settings: paired computers (switch, remove, add), appearance (theme, text size), haptics, about.
import * as Application from "expo-application";
import { router } from "expo-router";
import { Alert, View } from "react-native";

import { forgetComputer } from "@/features/chat/chatStore";
import { UpdateRow } from "@/features/update/UpdateRow";
import { haptic } from "@/lib/haptics";
import { untilText } from "@/lib/time";
import { goHome, routes } from "@/navigation";
import { useConnectionStatus } from "@/state/hooks";
import { removeMachine, setActive, useMachines, type Machine } from "@/state/machines";
import { useSettings, type ThemeMode } from "@/state/settings";
import type { TextSize } from "@/theme/tokens";
import { Icon, IconButton, Icons, ListRow, ListSection, Screen, Segmented, Switch, Text } from "@/ui";

const THEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const satisfies readonly { value: ThemeMode; label: string }[];

const SIZES = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
  { value: "xlarge", label: "Largest" },
] as const satisfies readonly { value: TextSize; label: string }[];

export function SettingsScreen() {
  const { machines, active } = useMachines();
  const theme = useSettings((s) => s.theme);
  const textSize = useSettings((s) => s.textSize);
  const haptics = useSettings((s) => s.haptics);
  const set = useSettings((s) => s.set);
  const status = useConnectionStatus();
  const activeName =
    status.kind === "online" ? status.machine : (machines.find((m) => active?.kind === "machine" && m.id === active.id)?.name ?? "This computer");

  return (
    <Screen scroll back title="Settings" contentClassName="gap-7 pt-3">
      <ListSection title="Computers" footer="The app talks to one computer at a time. Tap one to switch.">
        {machines.map((m) => (
          <MachineRow key={m.id} machine={m} active={active?.kind === "machine" && active.id === m.id} />
        ))}
        <ListRow
          title="Demo"
          subtitle="Invented agents, to look around"
          leading={<Icon icon={Icons.Sparkles} tone="fg-muted" />}
          trailing={active?.kind === "demo" ? <Icon icon={Icons.Check} tone="accent-text" /> : undefined}
          onPress={() => setActive({ kind: "demo" }).then(() => goHome())}
        />
        <ListRow title="Pair a computer" leading={<Icon icon={Icons.Plus} tone="accent-text" />} chevron onPress={() => router.push(routes.pair)} />
      </ListSection>

      <View className="gap-2">
        <Text variant="label" weight="medium" tone="muted" className="px-4">
          Appearance
        </Text>
        <View className="gap-4 rounded-lg border border-border bg-surface p-4">
          <View className="gap-2">
            <Text weight="medium">Theme</Text>
            <Segmented accessibilityLabel="Theme" options={THEMES} value={theme} onChange={(v) => set({ theme: v })} />
          </View>
          <View className="gap-2">
            <Text weight="medium">Text size</Text>
            <Segmented accessibilityLabel="Text size" options={SIZES} value={textSize} onChange={(v) => set({ textSize: v })} />
            <View className="mt-1 rounded-md bg-surface-2 px-3.5 py-3">
              <Text>Found it. The discount was hard-coded to 0, so coupons never applied.</Text>
              <Text variant="label" tone="muted" className="mt-1">
                Worked for 5m 18s · 12 steps
              </Text>
            </View>
          </View>
        </View>
      </View>

      <ListSection title="Feedback">
        <ListRow title="Haptics" subtitle="A light tap on presses, sends and answers" subtitleLines={2} trailing={<Switch label="Haptics" value={haptics} onChange={(v) => set({ haptics: v })} />} />
      </ListSection>

      <ListSection title="About">
        <ListRow title="Version" trailing={`${Application.nativeApplicationVersion ?? "dev"} (${Application.nativeBuildVersion ?? "0"})`} />
        <UpdateRow computer={activeName} />
        <ListRow title="Bridge protocol" trailing="1" />
      </ListSection>
    </Screen>
  );
}

function MachineRow({ machine, active }: { machine: Machine; active: boolean }) {
  const status = useConnectionStatus();
  const line = active ? `${machine.url} · ${statusText(status)}` : machine.url;
  const confirmRemove = () => {
    haptic("warning");
    Alert.alert(`Remove ${machine.name}?`, "The app forgets its address and token. Pair it again to come back.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => removeMachine(machine.id).then(() => forgetComputer(machine.id)) },
    ]);
  };
  return (
    <ListRow
      title={machine.name}
      subtitle={line}
      leading={<Icon icon={Icons.Laptop} tone={active ? "accent-text" : "fg-muted"} />}
      trailing={
        <View className="flex-row items-center">
          {active && <Icon icon={Icons.Check} tone="accent-text" />}
          <IconButton icon={Icons.Trash} label={`Remove ${machine.name}`} tone="fg-subtle" size={18} onPress={confirmRemove} />
        </View>
      }
      onPress={() => setActive({ kind: "machine", id: machine.id }).then(() => goHome())}
    />
  );
}

function statusText(s: ReturnType<typeof useConnectionStatus>) {
  switch (s.kind) {
    case "online":
      return "Connected";
    case "connecting":
      return "Connecting…";
    case "offline":
      return `Offline, retry ${untilText(s.retryAt)}`;
    case "denied":
      return "Refused";
    case "idle":
      return "Not connected";
  }
}
