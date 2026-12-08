// One component per feed row type (see feed.ts). Work rows (fold, group, call, thought, subagent)
// are 44 dp tall while closed, so the list can size them without measuring and folding never
// moves the rows above.
import { memo, useContext, useEffect, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { cn } from "@/lib/cn";
import { Icon, Icons, Text } from "@/ui";
import { KIND_ICON } from "./chatIcons";
import type { FeedEntry } from "./feed";
import { Markdown } from "./Markdown";
import { FeedContext } from "./feedContext";
import { AgentDetail, Output, ToolDetail } from "./ToolDetail";
import { describeTool, editStats, kindOf } from "./tools";

/** Height of a closed work row. */
export const WORK_ROW = 44;

type Of<T extends FeedEntry["type"]> = Extract<FeedEntry, { type: T }>;

export const FeedRow = memo(function FeedRow({ entry }: { entry: FeedEntry }) {
  switch (entry.type) {
    case "user":
      return <UserRow entry={entry} />;
    case "command":
      return <CommandRow entry={entry} />;
    case "text":
      return (
        <View className="py-2">
          <Markdown text={entry.block.text} />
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
  return (
    <View className="items-end gap-1 pb-2 pt-5">
      {!!b.from && (
        <Text variant="caption" tone="subtle" numberOfLines={1} className="pr-1">
          From {b.from}
        </Text>
      )}
      <View className="max-w-[88%] gap-1.5 rounded-xl bg-bubble px-3.5 py-2.5">
        <Text selectable className="text-bubble-fg" numberOfLines={long && !all ? LONG_PROMPT_LINES : undefined}>
          {b.text}
        </Text>
        {b.images > 0 && (
          <Text variant="caption" tone="muted">
            {b.images === 1 ? "1 image" : `${b.images} images`}
          </Text>
        )}
      </View>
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
  const label = s.state === "sending" ? "Sending…" : s.state === "queued" ? "Queued · Claude reads it after the current step" : "Sent";
  return (
    <View className="items-end gap-1 pb-2 pt-5">
      <View className="max-w-[88%] rounded-xl bg-bubble px-3.5 py-2.5 opacity-70">
        <Text className="text-bubble-fg" numberOfLines={LONG_PROMPT_LINES}>
          {s.text}
        </Text>
      </View>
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

/** Breathing opacity for the live row: transform/opacity only, so nothing moves around it. */
export function Pulse({ on, children }: { on: boolean; children: ReactNode }) {
  const o = useSharedValue(1);
  useEffect(() => {
    if (on) o.value = withRepeat(withTiming(0.4, { duration: 850, easing: Easing.inOut(Easing.quad) }), -1, true);
    else {
      cancelAnimation(o);
      o.value = withTiming(1, { duration: 120 });
    }
    return () => cancelAnimation(o);
  }, [on, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }, style]}>{children}</Animated.View>;
}

/** A small turning ring for work in progress (the platform spinner is too faint at 14 dp). */
export function Spinner({ size = 14 }: { size?: number }) {
  const turn = useSharedValue(0);
  useEffect(() => {
    turn.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(turn);
  }, [turn]);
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
      <Pulse on={e.live}>
        <Text variant="label" tone="muted" numberOfLines={1} className="shrink">
          {e.summary}
        </Text>
      </Pulse>
      <Failed n={e.failed} />
      <Chevron open={e.open} />
    </WorkRow>
  );
}

function ToolRow({ entry: e }: { entry: Of<"tool"> }) {
  const { cwd } = useContext(FeedContext);
  const d = describeTool(e.block, cwd);
  const stats = editStats(e.block);
  const failed = !!e.result?.isError;
  const waiting = !e.result && e.live;
  const row = (
    <WorkRow id={e.id} open={e.open} nested={e.nested} last={e.last} label={`${d.verb} ${d.target}`}>
      <View className="size-4 items-center justify-center">
        {waiting ? <Spinner size={14} /> : <Icon icon={failed ? Icons.AlertCircle : KIND_ICON[kindOf(e.block.name)]} size={16} tone={failed ? "error-text" : "fg-subtle"} />}
      </View>
      <Pulse on={waiting}>
        <Text variant="label" weight="medium" tone={failed ? "error" : "default"} numberOfLines={1} className="shrink-0">
          {d.verb}
        </Text>
        {!!d.target && (
          <Text variant="label" mono={d.mono} tone="muted" numberOfLines={1} className="shrink">
            {d.target}
          </Text>
        )}
        {!!d.detail && (
          <Text variant="caption" tone="subtle" numberOfLines={1} className="shrink" ellipsizeMode="head">
            {d.detail}
          </Text>
        )}
      </Pulse>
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
      <Pulse on={e.live}>
        <Text variant="label" tone="muted" numberOfLines={1} className="shrink">
          {label}
        </Text>
        {hasText && !e.open && (
          <Text variant="label" tone="subtle" numberOfLines={1} className="shrink">
            {e.block.text.split("\n")[0]}
          </Text>
        )}
      </Pulse>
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
        <Pulse on={waiting}>
          <Text variant="label" weight="medium" tone={failed ? "error" : "default"} numberOfLines={1} className="shrink">
            {title}
          </Text>
        </Pulse>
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
