// PLACEHOLDER screen view (phase 1b): the terminal's text, refreshed every second, and a key bar.
// The chat agent replaces this file's body (zoom, better key bar). Keep the export and its props.
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, View } from "react-native";

import type { KeyName, Screen as ScreenText } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { useConnection } from "@/state/connect";
import { useAgent } from "@/state/hooks";
import { Banner, Chip, Screen, Skeleton, Text, useIsWide } from "@/ui";

const KEYS: { label: string; keys: KeyName[] }[] = [
  { label: "esc", keys: ["esc"] },
  { label: "enter", keys: ["enter"] },
  { label: "↑", keys: ["up"] },
  { label: "↓", keys: ["down"] },
  { label: "tab", keys: ["tab"] },
  { label: "1", keys: ["1"] },
  { label: "2", keys: ["2"] },
  { label: "3", keys: ["3"] },
  { label: "y", keys: ["y"] },
  { label: "n", keys: ["n"] },
  { label: "^C", keys: ["ctrl+c"] },
];

export function TerminalScreen({ terminal }: { terminal: string }) {
  const connection = useConnection();
  const agent = useAgent(terminal);
  const wide = useIsWide();
  const [screen, setScreen] = useState<ScreenText | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!connection) return;
      let alive = true;
      const load = () =>
        connection.screen(terminal).then(
          (s) => alive && (setScreen(s), setError(null)),
          (e) => alive && setError(e instanceof Error ? e.message : String(e)),
        );
      load();
      const t = setInterval(load, 1000);
      return () => {
        alive = false;
        clearInterval(t);
      };
    }, [connection, terminal]),
  );

  const press = (keys: KeyName[]) => connection?.keys(terminal, keys).then((r) => !r.ok && haptic("error"));

  return (
    <Screen
      back={!wide || agent?.chat !== false}
      title={agent?.title ?? terminal}
      subtitle="Terminal"
      footer={
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2 px-4 py-3" className="border-t border-border">
          {KEYS.map((k) => (
            <Chip key={k.label} label={k.label} onPress={() => press(k.keys)} />
          ))}
        </ScrollView>
      }
    >
      {error && <Banner tone="error" title="Could not read the screen" message={error} className="mx-4 mb-2" />}
      {!screen ? (
        <View className="gap-2 p-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} width={`${40 + ((i * 37) % 55)}%`} height={12} />
          ))}
        </View>
      ) : (
        <ScrollView className="flex-1 bg-code-bg">
          <ScrollView horizontal contentContainerClassName="p-3">
            <Text variant="code" className="text-code-fg">
              {screen.text}
            </Text>
          </ScrollView>
        </ScrollView>
      )}
    </Screen>
  );
}
