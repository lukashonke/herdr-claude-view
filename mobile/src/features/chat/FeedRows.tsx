// One component per feed row type (see feed.ts). Work rows (fold, group, call, thought, subagent)
// are 44 dp tall while closed, so the list can size them without measuring and folding never
// moves the rows above.
import { useViewability } from "@legendapp/list/react-native";
import { memo, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { userPictures } from "@/client/userPictures";
import { cn } from "@/lib/cn";
import { withAlpha } from "@/lib/color";
import { useColors } from "@/theme/appearance";
import { Icon, Icons, Text } from "@/ui";
import { KIND_ICON } from "./chatIcons";
import type { FeedEntry } from "./feed";
import { Markdown } from "./Markdown";
import { MessagePictures } from "./MessagePictures";
import { FeedContext } from "./feedContext";
import { AgentDetail, Output, ToolDetail } from "./ToolDetail";
import { describeTool, editStats, kindOf } from "./tools";

/** Height of a closed work row. */
export const WORK_ROW = 44;
/** The feed's viewability config: rows ask whether they are on screen (`useViewability`). */
export const FEED_VIEWABILITY = { id: "feed", itemVisiblePercentThreshold: 1 } as const;

type Of<T extends FeedEntry["type"]> = Extract<FeedEntry, { type: T }>;

export const FeedRow = memo(function FeedRow({ entry }: { entry: FeedEntry }) {
  switch (entry.type) {
    case "user":
      return <UserRow entry={entry} />;
    case "command":
      return <CommandRow entry={entry} />;
    case "text":
      return (
        <View className="py-2" style={{ gap: 8 }}>
          {!!entry.block.text && <Markdown text={entry.block.text} />}
          {!!entry.block.pictures?.length && <MessagePictures ids={entry.block.pictures} align="start" />}
        </View>
      );
    case "notice":
      return <NoticeRow entry={entry} />;
    case "fold":
      return <FoldRow entry={entry} />;
    case "group":
      return <GroupRow entry={entry} />;
    case "tool":
      return <ToolRow entry={entry} />;
    case "thought":
      return <ThoughtRow entry={entry} />;
    case "agent":
      return <AgentRow entry={entry} />;
    case "pending":
      return <PendingRow entry={entry} />;
  }
});

// ------------------------------------------------------------------ the person's side

const LONG_PROMPT_LINES = 12;

function UserRow({ entry }: { entry: Of<"user"> }) {
  const { toggle, isOpen } = useContext(FeedContext);
  const b = entry.block;
  const long = b.text.length > 900 || b.text.split("\n").length > LONG_PROMPT_LINES;
  const moreId = `more:${entry.id}`;
  const all = isOpen(moreId);
  const pictures = userPictures(b);
  return (
    <View className="items-end gap-1 pb-2 pt-5">
      {!!b.from && (
        <Text variant="caption" tone="subtle" numberOfLines={1} className="pr-1">
          From {b.from}
        </Text>
      )}
      <MessagePictures ids={pictures.ids} pasted={pictures.pasted} />
      {!!b.text.trim() && (
        <View className="max-w-[88%] rounded-xl bg-bubble px-3.5 py-2.5">
          <Text selectable className="text-bubble-fg" numberOfLines={long && !all ? LONG_PROMPT_LINES : undefined}>
            {b.text}
          </Text>
        </View>
      )}
      {long && (
        <Pressable accessibilityRole="button" hitSlop={8} onPress={() => toggle(moreId)} className="min-h-8 justify-center px-1">
          <Text variant="label" tone="accent" weight="medium">
            {all ? "Show less" : "Show more"}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

function CommandRow({ entry }: { entry: Of<"command"> }) {
  const b = entry.block;
  return (
    <View className="items-end pb-2 pt-5">
      <View className="max-w-[88%] flex-row items-center gap-2 rounded-full bg-surface-2 px-3.5 py-2">
        <Text variant="label" mono weight="medium" tone="accent" numberOfLines={1}>
          {b.name}
        </Text>
        {!!b.args && (
          <Text variant="label" tone="muted" numberOfLines={2} className="shrink">
            {b.args}
          </Text>
        )}
      </View>
    </View>
  );
}

function PendingRow({ entry }: { entry: Of<"pending"> }) {
  const s = entry.send;
  const label = s.state === "sending" ? "Sending…" : s.state === "queued" ? "Queued · read after the current step" : "Sent";
  return (
    <View className="items-end gap-1 pb-2 pt-5">
      {!!s.pictures?.length && <MessagePictures local={s.pictures} dim />}
      {!!s.text && (
        <View className="max-w-[88%] rounded-xl bg-bubble px-3.5 py-2.5 opacity-70">
          <Text className="text-bubble-fg" numberOfLines={LONG_PROMPT_LINES}>
            {s.text}
          </Text>
        </View>
      )}
      <View className="flex-row items-center gap-1.5 pr-1">
        {s.state === "sending" ? <Spinner size={12} /> : <Icon icon={Icons.Check} size={12} tone="fg-subtle" />}
        <Text variant="caption" tone="subtle">
          {label}
        </Text>
      </View>
    </View>
  );
}

// ------------------------------------------------------------------ notices

function NoticeRow({ entry }: { entry: Of<"notice"> }) {
  const b = entry.block;
  if (b.tone === "compact")
    return (
      <View className="flex-row items-center gap-3 py-3">
        <View className="h-px flex-1 bg-separator" />
        <Text variant="caption" tone="subtle">
          {b.text}
        </Text>
        <View className="h-px flex-1 bg-separator" />
      </View>
    );
  if (b.tone === "output")
    return (
      <View className="py-2">
        <Output text={b.text} isError={false} id={entry.id} />
      </View>
    );
  if (b.tone === "error")
    return (
      <View className="my-2 flex-row gap-2 rounded-md bg-error-soft px-3 py-2.5">
        <View className="pt-0.5">
          <Icon icon={Icons.AlertCircle} size={16} tone="error-text" />
        </View>
        <Text selectable variant="label" tone="error" className="flex-1">
          {b.text}
        </Text>
      </View>
    );
  return (
    <View className="items-center py-2">
      <Text variant="label" tone="subtle" className="text-center">
        {b.text}
      </Text>
    </View>
  );
}

// ------------------------------------------------------------------ work rows

/** Width of the bright band that sweeps across a live row. */
const SHIMMER_BAND = 96;

/**
 * The live row's shimmer: the row's text sits under a veil of the screen color with a clear,
 * soft-edged band in it, and the veil slides across so the band sweeps the text left to right.
 * The slide is a UI-thread transform. It runs only while the row is on screen, the chat is the
 * focused screen and the app is in the foreground.
 */
export function Shimmer({ on, children }: { on: boolean; children: ReactNode }) {
  const colors = useColors();
  const { animate } = useContext(FeedContext);
  const [visible, setVisible] = useState(true);
  useViewability((t) => setVisible(t.isViewable), FEED_VIEWABILITY.id);
  const [width, setWidth] = useState(0);
  const run = on && animate && visible && width > 0;

  const x = useSharedValue(0);
  useEffect(() => {
    if (!run) {
      cancelAnimation(x);
      x.value = 0;
      return;
    }
    // 0 → 1 sweeps; 1 → 1.35 holds the band past the end: a short rest between sweeps.
    x.value = withRepeat(withTiming(1.35, { duration: 1900, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(x);
  }, [run, x]);
  const travel = width + SHIMMER_BAND;
  const veilStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -travel + Math.min(x.value, 1) * travel }] }));

  const veil = useMemo(() => {
    const total = 2 * width + SHIMMER_BAND;
    if (total <= 0) return undefined;
    const dim = withAlpha(colors.screen, 0.62);
    const clear = withAlpha(colors.screen, 0);
    const pct = (v: number) => `${((v / total) * 100).toFixed(2)}%`;
    return `linear-gradient(90deg, ${dim} 0%, ${dim} ${pct(width)}, ${clear} ${pct(width + SHIMMER_BAND / 2)}, ${dim} ${pct(width + SHIMMER_BAND)}, ${dim} 100%)`;
  }, [colors.screen, width]);

  return (
    <View
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0, overflow: "hidden" }}
    >
      {children}
      {run && (
        <Animated.View
          pointerEvents="none"
          style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width: 2 * width + SHIMMER_BAND, backgroundImage: veil }, veilStyle]}
        />
      )}
    </View>
  );
}

/** A small turning ring for work in progress (the platform spinner is too faint at 14 dp). */
export function Spinner({ size = 14 }: { size?: number }) {
  const { animate } = useContext(FeedContext);
  const turn = useSharedValue(0);
  useEffect(() => {
    if (!animate) return;
    turn.value = 0;
    turn.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(turn);
  }, [turn, animate]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 360}deg` }] }));
  return (
    <Animated.View style={style}>
      <Icon icon={Icons.Loader} size={size} tone="accent-text" strokeWidth={2.2} />
    </Animated.View>
  );
}

function Chevron({ open }: { open: boolean }) {
  return <Icon icon={open ? Icons.ChevronDown : Icons.ChevronRight} size={16} tone="fg-subtle" />;
}

function Failed({ n }: { n: number }) {
  if (!n) return null;
  return (
    <View className="h-5 justify-center rounded-full bg-error-soft px-2">
      <Text variant="micro" weight="medium" tone="error">
        {n} failed
      </Text>
    </View>
  );
}

/** A pressable 44 dp row; `nested` indents it under its group with a rail on the left. */
function WorkRow({
  id,
  open,
  nested,
  last,
  disabled,
  label,
  children,
}: {
  id: string;
  open: boolean;
  nested?: boolean;
  last?: boolean;
  disabled?: boolean;
  label: string;
  children: ReactNode;
}) {
  const { toggle } = useContext(FeedContext);
  return (
    <View className="flex-row">
      {nested && (
        <View className="w-7 items-center">
          <View className={cn("w-px bg-border-strong", last && !open ? "h-[22px]" : "flex-1")} />
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open, disabled: !!disabled }}
        disabled={disabled}
        onPress={() => toggle(id)}
        style={{ height: WORK_ROW }}
        className="min-w-0 flex-1 flex-row items-center gap-2 rounded-sm active:bg-surface-2"
      >
        {children}
      </Pressable>
    </View>
  );
}

function FoldRow({ entry: e }: { entry: Of<"fold"> }) {
  const steps = e.steps === 1 ? "1 step" : `${e.steps} steps`;
  const label = e.label ? `${e.label} · ${steps}` : `Worked · ${steps}`;
  return (
    <WorkRow id={e.id} open={e.open} label={label}>
      <Icon icon={Icons.CheckCircle} size={16} tone="fg-subtle" />
      <Text variant="label" tone="muted" numberOfLines={1} className="shrink">
        {label}
      </Text>
      <Failed n={e.failed} />
      <Chevron open={e.open} />
    </WorkRow>
  );
}

function GroupRow({ entry: e }: { entry: Of<"group"> }) {
  return (
    <WorkRow id={e.id} open={e.open} label={e.summary}>
      <View className="size-4 items-center justify-center">{e.live ? <Spinner size={14} /> : <Icon icon={KIND_ICON[e.kind]} size={16} tone="fg-subtle" />}</View>
      <Shimmer on={e.live}>
        <Text variant="label" tone="muted" numberOfLines={1} className="shrink">
          {e.summary}
        </Text>
      </Shimmer>
      <Failed n={e.failed} />
      <Chevron open={e.open} />
    </WorkRow>
  );
}

function ToolRow({ entry: e }: { entry: Of<"tool"> }) {
  const { cwd } = useContext(FeedContext);
  const d = describeTool(e.block, cwd, e.running);
  const stats = editStats(e.block);
  const failed = !!e.result?.isError;
  const waiting = !e.result && e.live;
  const row = (
    <WorkRow id={e.id} open={e.open} nested={e.nested} last={e.last} label={`${d.verb} ${d.target}`.trim() + (d.running ? "…" : "")}>
      <View className="size-4 items-center justify-center">
        {waiting ? <Spinner size={14} /> : <Icon icon={failed ? Icons.AlertCircle : KIND_ICON[kindOf(e.block.name)]} size={16} tone={failed ? "error-text" : "fg-subtle"} />}
      </View>
      <Shimmer on={waiting}>
        <Text variant="label" weight="medium" tone={failed ? "error" : "default"} numberOfLines={1} className="shrink-0">
          {d.verb}
          {d.running && !d.target ? "…" : ""}
        </Text>
        {!!d.target && (
          <Text variant="label" mono={d.mono} tone="muted" numberOfLines={1} className="shrink">
            {d.target}
            {d.running ? "…" : ""}
          </Text>
        )}
        {!!d.detail && (
          <Text variant="caption" tone="subtle" numberOfLines={1} className="shrink" ellipsizeMode="head">
            {d.detail}
          </Text>
        )}
      </Shimmer>
      <View className="flex-1" />
      {stats && (
        <View className="flex-row gap-1">
          {stats.add > 0 && (
            <Text variant="caption" mono className="text-diff-add-fg">
              +{stats.add}
            </Text>
          )}
          {stats.del > 0 && (
            <Text variant="caption" mono className="text-diff-del-fg">
              −{stats.del}
            </Text>
          )}
        </View>
      )}
      <Chevron open={e.open} />
    </WorkRow>
  );
  if (!e.open) return row;
  return (
    <View>
      {row}
      <View className="flex-row">
        {e.nested && (
          <View className="w-7 items-center">
            <View className={cn("w-px bg-border-strong", e.last ? "h-0" : "flex-1")} />
          </View>
        )}
        <View className="min-w-0 flex-1 pb-3">
          <ToolDetail block={e.block} result={e.result} live={e.live} />
        </View>
      </View>
    </View>
  );
}

function ThoughtRow({ entry: e }: { entry: Of<"thought"> }) {
  const secs = e.block.ms ? Math.max(1, Math.round(e.block.ms / 1000)) : 0;
  const label = secs ? `Thought for ${secs}s` : "Thought";
  const hasText = !!e.block.text;
  const row = (
    <WorkRow id={e.id} open={e.open} nested={e.nested} last={e.last} label={label} disabled={!hasText}>
      <View className="size-4 items-center justify-center">
        <Icon icon={KIND_ICON.thinking} size={16} tone="fg-subtle" />
      </View>
      <Shimmer on={e.live}>
        <Text variant="label" tone="muted" numberOfLines={1} className="shrink-0">
          {label}
        </Text>
        {hasText && !e.open && (
          <Text variant="label" tone="subtle" numberOfLines={1} className="shrink">
            {e.block.text.split("\n")[0]}
          </Text>
        )}
      </Shimmer>
      <View className="flex-1" />
      {hasText && <Chevron open={e.open} />}
    </WorkRow>
  );
  if (!e.open) return row;
  return (
    <View>
      {row}
      <View className={cn("pb-3", e.nested ? "pl-7" : "pl-6")}>
        <Markdown text={e.block.text} tone="muted" />
      </View>
    </View>
  );
}

function AgentRow({ entry: e }: { entry: Of<"agent"> }) {
  const i = e.block.input as Record<string, unknown>;
  const title = String(i.description || i.prompt || "Subagent").split("\n")[0]!;
  const type = typeof i.subagent_type === "string" ? i.subagent_type : null;
  const failed = !!e.result?.isError;
  const waiting = !e.result && e.live;
  return (
    <View>
      <WorkRow id={e.id} open={e.open} label={`Subagent: ${title}`}>
        <View className="size-4 items-center justify-center">
          {waiting ? <Spinner size={14} /> : <Icon icon={failed ? Icons.AlertCircle : KIND_ICON.agent} size={16} tone={failed ? "error-text" : "fg-subtle"} />}
        </View>
        <Shimmer on={waiting}>
          <Text variant="label" weight="medium" tone={failed ? "error" : "default"} numberOfLines={1} className="shrink">
            {title}
          </Text>
        </Shimmer>
        <View className="flex-1" />
        {type && (
          <View className="h-5 justify-center rounded-full bg-surface-2 px-2">
            <Text variant="micro" tone="muted" numberOfLines={1}>
              {type}
            </Text>
          </View>
        )}
        <Chevron open={e.open} />
      </WorkRow>
      {e.open && (
        <View className="pb-3 pl-6">
          <AgentDetail block={e.block} result={e.result} live={e.live} />
        </View>
      )}
    </View>
  );
}
