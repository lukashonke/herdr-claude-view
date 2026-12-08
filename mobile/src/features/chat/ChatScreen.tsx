// PLACEHOLDER chat (phase 1b): shows the session's blocks plainly so the data path can be seen
// end to end. The chat agent replaces this file's body (markdown, tool groups, composer, blocked
// card, scrolling rules). Keep the export and its props: the route passes `terminal`.
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import type { Block } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { routes } from "@/navigation";
import { useConnection } from "@/state/connect";
import { useAgent, useSession, useWatch } from "@/state/hooks";
import type { ToolResult } from "@/state/session";
import { loadEarlier } from "@/state/stores";
import { Banner, Button, Card, EmptyState, IconButton, Icons, Screen, Skeleton, StatusChip, Text, TextField, useIsWide } from "@/ui";
import { ConnectionBanner } from "../shell/ConnectionBanner";

export function ChatScreen({ terminal }: { terminal: string }) {
  useWatch(terminal);
  const connection = useConnection();
  const agent = useAgent(terminal);
  const session = useSession(terminal);
  const wide = useIsWide();
  const meta = session.meta;
  const state = meta?.state ?? agent?.state ?? "unknown";

  return (
    <Screen
      back={!wide}
      title={meta?.title ?? agent?.title ?? terminal}
      subtitle={<StatusChip state={state} size="sm" className="mt-0.5" />}
      right={<IconButton icon={Icons.Terminal} label="Show the terminal screen" onPress={() => router.push(routes.screen(terminal))} />}
      footer={meta && !session.unavailable ? <Composer terminal={terminal} /> : undefined}
    >
      <ConnectionBanner className="mx-4 mb-2" />
      {session.unavailable ? (
        <EmptyState icon={Icons.Terminal} title="No chat for this agent" message={session.unavailable} action={{ label: "Show the screen", onPress: () => router.push(routes.screen(terminal)) }} />
      ) : !session.loaded ? (
        <View className="gap-3 p-4">
          <Skeleton width="60%" height={14} />
          <Skeleton width="90%" height={12} />
          <Skeleton width="75%" height={12} />
        </View>
      ) : (
        <ScrollView contentContainerClassName="gap-3 p-4">
          {session.earlier && (
            <Button
              label={session.history.loading ? "Loading…" : "Show earlier"}
              loading={session.history.loading}
              size="sm"
              className="self-center"
              onPress={() => connection && loadEarlier(terminal, (c) => connection.history(terminal, c))}
            />
          )}
          {session.history.error && <Banner tone="error" title="Could not load earlier turns" message={session.history.error} />}
          {session.blocks.map((b) => (
            <BlockView key={b.id} block={b} result={b.kind === "tool" ? session.results[b.id] : undefined} />
          ))}
          {meta?.prompt && (
            <Card className="gap-3">
              <Text weight="semibold">{meta.prompt.title}</Text>
              {!!meta.prompt.detail && (
                <Text variant="code" tone="muted">
                  {meta.prompt.detail}
                </Text>
              )}
              {meta.prompt.options.map((o) => (
                <Button
                  key={o.id}
                  label={o.label}
                  variant={o.selected ? "primary" : "secondary"}
                  block
                  onPress={() => connection?.answer(terminal, o.id).then((r) => haptic(r.ok ? "success" : "error"))}
                />
              ))}
            </Card>
          )}
          {state === "blocked" && meta && !meta.prompt && (
            <Banner tone="warning" title="Claude is waiting in the terminal" action={{ label: "Open", onPress: () => router.push(routes.screen(terminal)) }} />
          )}
        </ScrollView>
      )}
    </Screen>
  );
}

function BlockView({ block: b, result }: { block: Block; result?: ToolResult }) {
  switch (b.kind) {
    case "user":
      return (
        <View className="max-w-[85%] self-end rounded-xl bg-bubble px-3.5 py-2.5">
          {!!b.from && (
            <Text variant="caption" tone="muted">
              from {b.from}
            </Text>
          )}
          <Text>{b.text}</Text>
        </View>
      );
    case "text":
      return <Text>{b.text}</Text>;
    case "thinking":
      return (
        <Text variant="label" tone="subtle">
          Thought{b.ms ? ` for ${(b.ms / 1000).toFixed(1)}s` : ""}
        </Text>
      );
    case "command":
      return (
        <Text variant="code" tone="accent">
          {b.name} {b.args}
        </Text>
      );
    case "notice":
      return (
        <Text variant="label" tone={b.tone === "error" ? "error" : "muted"} className="self-center">
          {b.text}
        </Text>
      );
    case "tool": {
      const first = Object.values(b.input)[0];
      return (
        <View className="gap-1 rounded-md bg-surface-2 px-3 py-2">
          <Text variant="label" weight="medium" tone={result?.isError ? "error" : "default"} numberOfLines={1}>
            {b.name} · {typeof first === "string" ? first : ""}
          </Text>
          {result ? (
            <Text variant="code" tone={result.isError ? "error" : "muted"} numberOfLines={3}>
              {result.text || "(no output)"}
            </Text>
          ) : (
            <Text variant="caption" tone="subtle">
              running…
            </Text>
          )}
        </View>
      );
    }
  }
}

function Composer({ terminal }: { terminal: string }) {
  const connection = useConnection();
  const gate = useSession(terminal).meta?.input;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = gate && !gate.ok ? gate.reason : null;
  const send = async () => {
    if (!connection || !text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const g = await connection.send(terminal, text.trim());
      if (g.ok) {
        setText("");
        haptic("success");
      } else setError(g.reason);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      haptic("error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <View className="gap-2 border-t border-border bg-screen px-4 pb-2 pt-3">
      <TextField
        value={text}
        onChangeText={setText}
        editable={!closed}
        placeholder={closed ?? "Message Claude"}
        multiline
        error={error}
        trailing={<IconButton icon={Icons.ArrowUp} label="Send" variant="accent" size={18} disabled={!!closed || !text.trim() || busy} onPress={send} />}
      />
    </View>
  );
}
