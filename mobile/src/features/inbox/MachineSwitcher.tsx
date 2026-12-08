// Switch between paired computers from the inbox header (shown when there is more than one).
import { router } from "expo-router";
import { View } from "react-native";

import { goHome, routes } from "@/navigation";
import { setActive, useMachines } from "@/state/machines";
import { Icon, Icons, ListRow, Sheet } from "@/ui";

/** True when there is anything to switch to: two computers, or a computer and the demo. */
export function useCanSwitchMachine(): boolean {
  const machines = useMachines((s) => s.machines);
  const active = useMachines((s) => s.active);
  return machines.length + (active?.kind === "demo" ? 1 : 0) > 1;
}

export function MachineSwitcher({ open, onClose }: { open: boolean; onClose: () => void }) {
  const machines = useMachines((s) => s.machines);
  const active = useMachines((s) => s.active);
  const pick = (next: Parameters<typeof setActive>[0]) => {
    onClose();
    setActive(next).then(() => goHome());
  };
  return (
    <Sheet open={open} onClose={onClose} title="Computers">
      <View className="-mx-5 pb-1">
        {machines.map((m) => {
          const on = active?.kind === "machine" && active.id === m.id;
          return (
            <ListRow
              key={m.id}
              title={m.name}
              subtitle={m.url.replace(/^https?:\/\//, "")}
              leading={<Icon icon={Icons.Laptop} tone={on ? "accent-text" : "fg-muted"} />}
              trailing={on ? <Icon icon={Icons.Check} tone="accent-text" /> : undefined}
              selected={on}
              className="px-5"
              onPress={() => (on ? onClose() : pick({ kind: "machine", id: m.id }))}
            />
          );
        })}
        {active?.kind === "demo" && (
          <ListRow title="Demo" subtitle="Invented agents" leading={<Icon icon={Icons.Sparkles} tone="accent-text" />} trailing={<Icon icon={Icons.Check} tone="accent-text" />} selected className="px-5" onPress={onClose} />
        )}
        <ListRow
          title="Pair a computer"
          leading={<Icon icon={Icons.Plus} tone="accent-text" />}
          chevron
          className="px-5"
          onPress={() => {
            onClose();
            router.push(routes.pair);
          }}
        />
      </View>
    </Sheet>
  );
}
