// The card above the composer while Claude waits on a dialog: the question, what it is about,
// and one button per option. The bridge presses the option's key after herdr's quiet wait
// (about 3 s), so a pressed option shows progress and every button stays off until the next
// `meta` arrives. A refusal (409: "already answered", "The dialog changed") shows its reason and
// keeps the buttons off until the next `meta`: the bridge takes one answer per dialog. When the dialog could not be
// read (`prompt: null`), the card offers the terminal screen instead.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";

import type { Prompt, SessionMeta } from "@/client/protocol";
import { haptic } from "@/lib/haptics";
import { cn } from "@/lib/cn";
import { useConnection } from "@/state/connect";
import { useColors } from "@/theme/appearance";
import { Button, Icon, Icons, Text } from "@/ui";
import { detailParts, PLAN_TITLE } from "./prompt";

const LONG_DETAIL_LINES = 6;
const LONG_DETAIL_CHARS = 420;

/** `stale`: the meta is from before the current watch; the card stays (no layout jump) but its
 *  options wait for a fresh meta, since the dialog may have been answered at the desktop. */
export function BlockedCard({ terminal, meta, stale = false, onShowScreen, maxHeight }: { terminal: string; meta: SessionMeta; stale?: boolean; onShowScreen: () => void; maxHeight: number }) {
  const p = meta.prompt;
  if (!p)
    return (
      <View className="mx-3 my-2 flex-row items-center gap-3 rounded-lg border border-blocked/30 bg-blocked-soft px-3.5 py-3">
        <Icon icon={Icons.AlertTriangle} size={18} tone="blocked-text" />
        <View className="min-w-0 flex-1">
          <Text variant="label" weight="semibold" tone="blocked">
            Claude is waiting in the terminal
          </Text>
          <Text variant="label" tone="blocked" className="opacity-90">
            This dialog can't be answered here. Answer it on the screen.
          </Text>
        </View>
        <Button label="Screen" icon={Icons.Terminal} size="sm" variant="secondary" onPress={onShowScreen} />
      </View>
    );
  return <PromptCard terminal={terminal} meta={meta} prompt={p} stale={stale} maxHeight={maxHeight} />;
}

function PromptCard({ terminal, meta, prompt: p, stale, maxHeight }: { terminal: string; meta: SessionMeta; prompt: Prompt; stale: boolean; maxHeight: number }) {
  const connection = useConnection();
  const colors = useColors();
  // The option being answered, and the meta it was answered against: a newer meta ends it.
  const [answering, setAnswering] = useState<{ option: string; meta: SessionMeta } | null>(null);
  // The meta whose answer the bridge refused: retrying the same dialog only gets refused again.
  const [refused, setRefused] = useState<SessionMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  // Set synchronously, so a double tap can't send two answers before the next render.
  const sending = useRef(false);
  useEffect(() => {
    if (answering && answering.meta !== meta) setAnswering(null);
  }, [meta, answering]);
  useEffect(() => {
    setError(null);
    setExpanded(false);
  }, [p.title, p.detail]);

  const waiting = !!answering && answering.meta === meta;
  const busy = waiting || refused === meta;
  const { label, code, note } = detailParts(p);
  // The longer part collapses; a short command above a long plan stays whole.
  const isLong = (s: string | null) => !!s && (s.split("\n").length > LONG_DETAIL_LINES || s.length > LONG_DETAIL_CHARS);
  const long = isLong(code) || isLong(note);
  const clamp = (s: string | null) => (isLong(s) && !expanded ? LONG_DETAIL_LINES : undefined);

  const answer = async (option: string) => {
    if (!connection || busy || stale || sending.current) return;
    sending.current = true;
    haptic("tap");
    setError(null);
    setAnswering({ option, meta });
    try {
      const r = await connection.answer(terminal, option);
      if (r.ok) haptic("success");
      else {
        setAnswering(null);
        setRefused(meta);
        setError(r.reason);
        haptic("error");
      }
    } catch (e) {
      // The request didn't get through (network, timeout): trying again is fine.
      setAnswering(null);
      setError(e instanceof Error ? e.message : String(e));
      haptic("error");
    } finally {
      sending.current = false;
    }
  };

  return (
    <View className="mx-3 my-2 overflow-hidden rounded-lg border border-blocked/35 bg-surface" style={maxHeight > 0 ? { maxHeight } : undefined}>
      <View className="flex-row items-center gap-2 bg-blocked-soft px-3.5 py-2">
        <Icon icon={Icons.AlertTriangle} size={14} tone="blocked-text" />
        <Text variant="caption" weight="semibold" tone="blocked">
          {p.kind === "question" ? "Claude asks" : p.title === PLAN_TITLE ? "Plan ready" : "Needs your permission"}
        </Text>
      </View>
      <ScrollView nestedScrollEnabled bounces={false} contentContainerClassName="gap-2.5 px-3.5 pb-3.5 pt-3">
        <Text weight="semibold">{p.title}</Text>
        {(!!code || !!note) && (
          <View className="gap-1.5">
            {(!!label || !!note) && (
              <View className="gap-0.5">
                {!!label && (
                  <Text variant="caption" weight="semibold" tone="subtle">
                    {label}
                  </Text>
                )}
                {!!note && (
                  <Text selectable variant="label" tone="muted" numberOfLines={clamp(note)}>
                    {note}
                  </Text>
                )}
              </View>
            )}
            {!!code && (
              <View className="rounded-md bg-code-bg px-3 py-2">
                <Text selectable variant="code" tone="muted" numberOfLines={clamp(code)}>
                  {code}
                </Text>
              </View>
            )}
            {long && (
              <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setExpanded((x) => !x)} className="min-h-8 justify-center self-start">
                <Text variant="label" weight="medium" tone="accent">
                  {expanded ? "Show less" : "Show all"}
                </Text>
              </Pressable>
            )}
          </View>
        )}
        <View className="gap-2">
          {p.options.map((o, i) => {
            const pressed = answering?.option === o.id && waiting;
            return (
              <Pressable
                key={o.id}
                accessibilityRole="button"
                accessibilityLabel={o.description ? `${o.label}. ${o.description}` : o.label}
                accessibilityState={{ disabled: busy || stale, selected: o.selected, busy: pressed }}
                // Off, not dimmed, while stale: the fresh meta comes within a moment.
                disabled={busy || stale}
                onPress={() => answer(o.id)}
                className={cn(
                  "min-h-11 flex-row items-center gap-3 rounded-md border px-3 py-2.5",
                  o.selected ? "border-accent bg-accent-soft" : "border-border bg-surface-2",
                  busy && !pressed && "opacity-50",
                  "active:opacity-80",
                )}
              >
                <View className={cn("size-6 items-center justify-center rounded-full", o.selected ? "bg-accent" : "bg-surface-3")}>
                  {pressed ? (
                    <ActivityIndicator size={12} color={o.selected ? colors["accent-fg"] : colors.fg} />
                  ) : (
                    <Text variant="caption" weight="semibold" tone={o.selected ? "on-accent" : "muted"}>
                      {i + 1}
                    </Text>
                  )}
                </View>
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text variant="label" weight={o.selected ? "semibold" : "medium"} tone={o.selected ? "accent" : "default"}>
                    {o.label}
                  </Text>
                  {!!o.description && (
                    <Text variant="caption" tone="muted">
                      {o.description}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          })}
        </View>
        {waiting && (
          <Text variant="caption" tone="subtle">
            Answering… Claude picks it up in a few seconds.
          </Text>
        )}
        {!!error && (
          <View className="flex-row items-center gap-2">
            <Icon icon={Icons.AlertCircle} size={14} tone="error-text" />
            <Text variant="label" tone="error" className="flex-1">
              {error}
            </Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
