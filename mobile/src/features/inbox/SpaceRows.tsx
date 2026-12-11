// The list grouped by space, like the desktop sidebar: a header per space (avatar, name, branch
// with ahead/behind; the agent count is only spoken) and two-line agent rows under it, each with a state
// dot under the space's avatar. Also the spaces view's row (a whole space on two lines), the space
// avatar the other views use, and the folded "Hibernated" row at the end of the list.
import { memo } from "react";
import { Pressable, View } from "react-native";

import type { AgentSummary } from "@/client/protocol";
import { relativeTime, spokenTime } from "@/lib/time";
import { cn } from "@/lib/cn";
import { useColors, useTypeScale } from "@/theme/appearance";
import { Icon, Icons, Text } from "@/ui";
import { AgentDot } from "./AgentDot";
import type { TextRole } from "@/theme/tokens";
import { Highlight } from "./Highlight";
import { placeLine, spaceLine, statusLine, type InboxItem, type PriorityLook, type Range, type SearchMatch } from "./model";
import type { Density } from "./options";
import { gitTail, NO_SPACE, type SpaceInfo } from "./spaces";

/** Geometry of the space view, so headers, rows, the helpers toggle and tree lines line up. */
export const SPACE_ROW = {
  gutter: 16,
  avatar: 26,
  gap: 10,
  dot: 8,
  /** How far a helper's dot sits right of its parent's. */
  helperIndent: 18,
  /** How far a worktree space's group (header and rows) sits right of its checkout's. */
  worktreeIndent: 20,
} as const;

/** Left edge of a row's state dot: centered under the header's avatar, or at the gutter. */
export const dotLeft = (avatars: boolean, worktree = false) =>
  (worktree ? SPACE_ROW.worktreeIndent : 0) + (avatars ? SPACE_ROW.gutter + SPACE_ROW.avatar / 2 - SPACE_ROW.dot / 2 : SPACE_ROW.gutter);
/** Where a row's text starts: under the space's name. */
export const textLeft = (avatars: boolean, worktree = false) =>
  (worktree ? SPACE_ROW.worktreeIndent : 0) + (avatars ? SPACE_ROW.gutter + SPACE_ROW.avatar + SPACE_ROW.gap : SPACE_ROW.gutter + SPACE_ROW.dot + SPACE_ROW.gap);

const LETTER: Record<number, TextRole> = { 26: "label", 28: "caption", 34: "body" };

/** A space's letter on its color; outlined grey for the desktop's lowest priority. */
export function SpaceAvatar({ space, size, outlined }: { space: SpaceInfo; size: number; outlined: boolean }) {
  const colors = useColors();
  const radius = Math.round(size * 0.27);
  if (space === NO_SPACE)
    return (
      <View style={{ width: size, height: size, borderRadius: radius }} className="items-center justify-center bg-surface-2">
        <Icon icon={Icons.Terminal} size={Math.round(size * 0.55)} tone="fg-subtle" />
      </View>
    );
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: outlined ? "transparent" : space.color,
        borderWidth: outlined ? 1 : 0,
        borderColor: colors["fg-subtle"],
      }}
      className="items-center justify-center"
    >
      <Text variant={LETTER[size] ?? "label"} weight="semibold" maxFontSizeMultiplier={1} style={{ color: outlined ? colors["fg-subtle"] : colors["avatar-fg"] }}>
        {space.letter}
      </Text>
    </View>
  );
}

/** A space's name and, as on the desktop, `repo · branch` and ahead/behind after it. The tail gives
 *  way first, then the name; the counts stay. */
export function SpaceTitle({ space, look, git, variant = "body" }: { space: SpaceInfo; look: PriorityLook; git: boolean; variant?: "body" | "headline" }) {
  const colors = useColors();
  const tail = git ? gitTail(space) : null;
  return (
    <>
      <Text variant={variant} weight="semibold" tone={look.high ? "error" : "default"} numberOfLines={1} style={{ flexShrink: 1 }}>
        {space.name}
      </Text>
      {!!tail?.where && (
        <Text variant="caption" mono tone="subtle" numberOfLines={1} className="ml-2 min-w-0" style={{ flexShrink: 100 }}>
          {tail.where}
        </Text>
      )}
      {!!tail && tail.ahead > 0 && (
        <Text variant="caption" style={{ color: colors["git-ahead"] }} className="ml-1.5 shrink-0 tabular-nums">
          ↑{tail.ahead}
        </Text>
      )}
      {!!tail && tail.behind > 0 && (
        <Text variant="caption" style={{ color: colors["git-behind"] }} className="ml-1.5 shrink-0 tabular-nums">
          ↓{tail.behind}
        </Text>
      )}
    </>
  );
}

/** What a screen reader says for a space: its name, git state and `extra` (the agent count, which
 *  the list header doesn't show). */
export function spaceLabel(space: SpaceInfo, git: boolean, ...extra: (string | null | false)[]): string {
  const tail = git ? gitTail(space) : null;
  return [space.name, tail?.where, tail?.ahead ? `${tail.ahead} ahead` : null, tail?.behind ? `${tail.behind} behind` : null, ...extra].filter(Boolean).join(", ");
}

/** A space's header in the list. A tap opens the space on the agent that most needs the person; a
 *  long press starts a new terminal in it, when the bridge can. */
export function SpaceHeader({
  space,
  look,
  label,
  worktree,
  avatars,
  git,
  onPress,
  onNewTerminal,
}: {
  space: SpaceInfo;
  look: PriorityLook;
  label: string;
  worktree: boolean;
  avatars: boolean;
  git: boolean;
  onPress?: (space: SpaceInfo) => void;
  onNewTerminal?: (space: SpaceInfo) => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "header"}
      accessibilityLabel={spaceLabel(space, git, worktree && "worktree", label)}
      accessibilityHint={onPress ? "Opens the space" : undefined}
      accessibilityActions={onNewTerminal ? [{ name: "longpress", label: "New terminal" }] : undefined}
      onAccessibilityAction={onNewTerminal && ((e) => e.nativeEvent.actionName === "longpress" && onNewTerminal(space))}
      disabled={!onPress && !onNewTerminal}
      onPress={onPress && (() => onPress(space))}
      onLongPress={onNewTerminal && (() => onNewTerminal(space))}
      className="min-h-10 flex-row items-center bg-screen pb-1 pt-3 active:bg-surface-2"
      style={{ paddingLeft: SPACE_ROW.gutter + (worktree ? SPACE_ROW.worktreeIndent : 0), paddingRight: SPACE_ROW.gutter, gap: SPACE_ROW.gap }}
    >
      <View style={{ opacity: look.dim ? 0.5 : 1 }} className="min-w-0 flex-1 flex-row items-center" pointerEvents="none">
        {/* A worktree under its checkout: indented, a branch glyph where the avatar would be, as on
            the desktop. Its rows move in with it, their dots under the glyph. */}
        {worktree ? (
          <View style={{ width: avatars ? SPACE_ROW.avatar : SPACE_ROW.dot, marginRight: SPACE_ROW.gap }} className="items-center">
            <Icon icon={Icons.GitBranch} size={16} tone="fg-subtle" />
          </View>
        ) : (
          avatars && (
            <View style={{ marginRight: SPACE_ROW.gap }}>
              <SpaceAvatar space={space} size={SPACE_ROW.avatar} outlined={look.outlined} />
            </View>
          )
        )}
        <SpaceTitle space={space} look={look} git={git} />
      </View>
    </Pressable>
  );
}

/** The spaces view's row: a larger avatar than a header's, since the row stands alone. */
const SPACE_LIST = { avatar: 34, compactAvatar: 28, gap: 12, glyph: 18 } as const;

export interface SpaceListRowProps {
  item: Extract<InboxItem, { type: "spaceRow" }>;
  /** An agent of this space is open beside the list. */
  selected: boolean;
  now: number;
  avatars: boolean;
  git: boolean;
  density: Density;
  onPress: (space: SpaceInfo) => void;
  /** Set when the bridge can start a terminal in this space. */
  onNewTerminal?: (space: SpaceInfo) => void;
}

/**
 * A whole space as one row: its avatar, name and git state, then what its agents are doing, with
 * the time of the newest activity and the unread dot on the right. A tap opens the space; in a
 * space without agents it starts a terminal there instead, as a long press does in any space.
 */
export const SpaceListRow = memo(function SpaceListRow({ item, selected, now, avatars, git, density, onPress, onNewTerminal }: SpaceListRowProps) {
  const colors = useColors();
  const type = useTypeScale();
  const { space, look, worktree, lead } = item;
  const compact = density === "compact";
  const size = compact ? SPACE_LIST.compactAvatar : SPACE_LIST.avatar;
  const pad = compact ? 5 : 8;
  const line = spaceLine(item);
  const empty = item.count === 0;
  const act = empty ? onNewTerminal : onPress;
  const bg = selected ? colors["accent-soft"] : colors.screen;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spaceLabel(space, git, worktree && "worktree", item.unread > 0 && "unread", line.lead, line.text, item.newest !== null && spokenTime(item.newest, now))}
      accessibilityHint={empty ? (onNewTerminal ? "Starts a terminal in the space" : undefined) : "Opens the space"}
      accessibilityState={{ selected, disabled: !act }}
      accessibilityActions={!empty && onNewTerminal ? [{ name: "longpress", label: "New terminal" }] : undefined}
      onAccessibilityAction={onNewTerminal && ((e) => e.nativeEvent.actionName === "longpress" && onNewTerminal(space))}
      disabled={!act}
      onPress={act && (() => act(space))}
      onLongPress={onNewTerminal && (() => onNewTerminal(space))}
      delayLongPress={380}
      unstable_pressDelay={60}
      style={({ pressed }) => ({
        backgroundColor: pressed && !selected ? colors["surface-2"] : bg,
        paddingTop: pad,
        paddingBottom: pad,
        paddingLeft: SPACE_ROW.gutter + (worktree ? SPACE_ROW.worktreeIndent : 0),
        paddingRight: SPACE_ROW.gutter,
      })}
    >
      <View style={{ opacity: look.dim ? 0.5 : 1 }} className="flex-row items-center" pointerEvents="none">
        {worktree ? (
          <View style={{ width: avatars ? size : SPACE_LIST.glyph, marginRight: SPACE_LIST.gap }} className="items-center">
            <Icon icon={Icons.GitBranch} size={SPACE_LIST.glyph} tone="fg-subtle" />
          </View>
        ) : (
          avatars && (
            <View style={{ marginRight: SPACE_LIST.gap }}>
              <SpaceAvatar space={space} size={size} outlined={look.outlined} />
            </View>
          )
        )}
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center">
            <SpaceTitle space={space} look={look} git={git} />
          </View>
          <View className="flex-row items-center gap-1.5">
            {!!lead && (
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <AgentDot agent={lead} size={SPACE_ROW.dot} />
              </View>
            )}
            <Text variant="label" tone={empty ? "subtle" : "muted"} numberOfLines={1} className="shrink">
              {!!line.lead && (
                <Text variant="label" weight="medium" tone={lead?.state === "error" ? "error" : "blocked"}>
                  {line.lead}
                </Text>
              )}
              {line.lead && line.text ? " · " : ""}
              {line.text}
            </Text>
          </View>
        </View>
        {item.newest !== null && (
          <View className="ml-2.5 flex-row items-center gap-1.5 self-start" style={{ minHeight: type.body.line }}>
            <Text variant="label" tone={item.unread ? "default" : "subtle"} weight={item.unread ? "medium" : "regular"} className="tabular-nums" numberOfLines={1}>
              {relativeTime(item.newest, now)}
            </Text>
            <View className="w-2 items-center">{item.unread > 0 && <View accessibilityElementsHidden className="size-2 rounded-full bg-accent" />}</View>
          </View>
        )}
      </View>
    </Pressable>
  );
});

export interface SpaceAgentRowProps {
  agent: AgentSummary;
  look: PriorityLook;
  depth: 0 | 1;
  hasHelpers: boolean;
  lastHelper: boolean;
  match: SearchMatch | null;
  selected: boolean;
  now: number;
  /** In a worktree group drawn under its checkout. */
  worktree: boolean;
  avatars: boolean;
  preview: boolean;
  density: Density;
  onPress: (agent: AgentSummary) => void;
  onLongPress: (agent: AgentSummary) => void;
}

/** Two lines: the title, then why it waits or what it last said. The time and unread dot right. */
export const SpaceAgentRow = memo(function SpaceAgentRow({ agent, look, depth, hasHelpers, lastHelper, match, selected, now, worktree, avatars, preview, density, onPress, onLongPress }: SpaceAgentRowProps) {
  const colors = useColors();
  const type = useTypeScale();
  const bg = selected ? colors["accent-soft"] : colors.screen;
  const helper = depth === 1;
  const status = statusLine(agent, { preview });
  // A search that hit only the place or folder shows that line instead of the status, highlighted.
  const place = placeLine(agent);
  const hitTitle = !!match && match.title.length > 0;
  const showCwd = !!match && !hitTitle && match.place.length === 0 && match.cwd.length > 0 && !!agent.cwd;
  const showPlace = !!match && !hitTitle && match.place.length > 0 && !!place;
  const time = relativeTime(agent.since, now);
  const pad = density === "compact" ? 3 : 6;
  const dotX = dotLeft(avatars, worktree) + (helper ? SPACE_ROW.helperIndent : 0);
  const textX = textLeft(avatars, worktree) + (helper ? SPACE_ROW.helperIndent : 0);
  const guideX = dotLeft(avatars, worktree) + SPACE_ROW.dot / 2;
  // The dot sits on the title's first line: half a line down, minus half the dot.
  const dotTop = pad + type.body.line / 2 - SPACE_ROW.dot / 2;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[agent.title, agent.unread ? "unread" : null, status.lead, status.text, place, spokenTime(agent.since, now)].filter(Boolean).join(", ")}
      accessibilityHint={agent.chat ? "Opens the chat" : "Opens the terminal screen"}
      accessibilityState={{ selected }}
      accessibilityActions={[{ name: "longpress", label: "More actions" }]}
      onAccessibilityAction={(e) => e.nativeEvent.actionName === "longpress" && onLongPress(agent)}
      onPress={() => onPress(agent)}
      onLongPress={() => onLongPress(agent)}
      delayLongPress={380}
      unstable_pressDelay={60}
      style={({ pressed }) => ({ backgroundColor: pressed && !selected ? colors["surface-2"] : bg, paddingTop: pad, paddingBottom: pad, paddingLeft: textX, paddingRight: SPACE_ROW.gutter })}
      className="flex-row gap-2.5"
    >
      <View style={{ position: "absolute", inset: 0, opacity: look.dim ? 0.5 : 1 }} pointerEvents="none">
        {/* Tree guide: down from a parent's dot; into each helper's dot. */}
        {hasHelpers && <View style={{ position: "absolute", left: guideX, top: dotTop + SPACE_ROW.dot + 3, bottom: 0, width: 1, backgroundColor: colors["border-strong"] }} />}
        {helper && (
          <>
            <View style={{ position: "absolute", left: guideX, top: 0, height: lastHelper ? dotTop + SPACE_ROW.dot / 2 : undefined, bottom: lastHelper ? undefined : 0, width: 1, backgroundColor: colors["border-strong"] }} />
            <View style={{ position: "absolute", left: guideX, top: dotTop + SPACE_ROW.dot / 2, width: dotX - guideX - 3, height: 1, backgroundColor: colors["border-strong"] }} />
          </>
        )}
        <View style={{ position: "absolute", left: dotX, top: dotTop }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <AgentDot agent={agent} size={SPACE_ROW.dot} />
        </View>
      </View>
      <View className="min-w-0 flex-1" style={{ opacity: look.dim ? 0.5 : 1 }}>
        <View className="flex-row items-center gap-1.5">
          <Highlight text={agent.title} ranges={match?.title ?? []} weight="medium" variant="body" className="shrink" />
          {agent.pinned && <Icon icon={Icons.Pin} size={12} tone="fg-subtle" />}
        </View>
        {showCwd || showPlace ? (
          <Highlight text={showCwd ? agent.cwd! : place!} ranges={(showCwd ? match!.cwd : match!.place) as Range[]} variant="label" tone="subtle" mono={showCwd} />
        ) : (
          <StatusText status={status} />
        )}
      </View>
      <View className="flex-row items-center gap-1.5 self-start" style={{ opacity: look.dim ? 0.5 : 1, minHeight: type.body.line }}>
        <Text variant="label" tone={agent.unread ? "default" : "subtle"} weight={agent.unread ? "medium" : "regular"} className="tabular-nums" numberOfLines={1}>
          {time}
        </Text>
        <View className="w-2 items-center">{agent.unread && <View accessibilityElementsHidden className="size-2 rounded-full bg-accent" />}</View>
      </View>
    </Pressable>
  );
});

export function StatusText({ status, variant = "label" }: { status: ReturnType<typeof statusLine>; variant?: TextRole }) {
  if (!status.lead && !status.text) return null;
  return (
    <Text variant={variant} tone="muted" numberOfLines={1}>
      {!!status.lead && (
        <Text variant={variant} weight="medium" tone={status.leadTone ?? "default"}>
          {status.lead}
        </Text>
      )}
      {status.lead && status.text ? " · " : ""}
      {status.text}
    </Text>
  );
}

/** The space view's "3 helpers" fold toggle, its chevron over the helpers' dots. */
export function SpaceHelpersToggle({ total, hidden, collapsed, avatars, worktree, dim, onPress }: { total: number; hidden: number; collapsed: boolean; avatars: boolean; worktree: boolean; dim: boolean; onPress: () => void }) {
  const colors = useColors();
  const label = collapsed ? (hidden === total ? `${total} ${total === 1 ? "helper" : "helpers"}` : `${hidden} more ${hidden === 1 ? "helper" : "helpers"}`) : `Hide ${total === 1 ? "helper" : "helpers"}`;
  const guideX = dotLeft(avatars, worktree) + SPACE_ROW.dot / 2;
  const helperDot = dotLeft(avatars, worktree) + SPACE_ROW.helperIndent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: !collapsed }}
      onPress={onPress}
      android_ripple={{ color: colors["surface-3"], foreground: true }}
      className="min-h-8 flex-row items-center pr-4"
      style={{ paddingLeft: textLeft(avatars, worktree) + SPACE_ROW.helperIndent, opacity: dim ? 0.5 : 1 }}
    >
      <View pointerEvents="none" style={{ position: "absolute", left: guideX, top: 0, bottom: collapsed && hidden === total ? "50%" : 0, width: 1, backgroundColor: colors["border-strong"] }} />
      {collapsed && <View pointerEvents="none" style={{ position: "absolute", left: guideX, top: "50%", width: helperDot - guideX - 3, height: 1, backgroundColor: colors["border-strong"] }} />}
      <View pointerEvents="none" style={{ position: "absolute", left: helperDot + SPACE_ROW.dot / 2 - 8, top: 0, bottom: 0, justifyContent: "center" }}>
        <Icon icon={collapsed ? Icons.ChevronRight : Icons.ChevronDown} size={16} tone="fg-muted" />
      </View>
      <Text variant="label" weight="medium" tone="muted">
        {label}
      </Text>
    </Pressable>
  );
}

/** "Hibernated · 3" at the end of the list; opens the read-only list. */
export function HibernatedRow({ count, onPress }: { count: number; onPress: () => void }) {
  const colors = useColors();
  return (
    <View className="px-4 pb-2 pt-4">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${count} hibernated ${count === 1 ? "space" : "spaces"}`}
        accessibilityHint="Lists them"
        onPress={onPress}
        android_ripple={{ color: colors["surface-3"], foreground: true }}
        className="min-h-11 flex-row items-center gap-2.5 overflow-hidden rounded-xl border border-border bg-surface px-3.5"
      >
        <Icon icon={Icons.Archive} size={16} tone="fg-muted" />
        <Text variant="label" tone="muted" className="flex-1" numberOfLines={1}>
          Hibernated · {count}
        </Text>
        <Icon icon={Icons.ChevronRight} size={14} tone="fg-subtle" />
      </Pressable>
    </View>
  );
}

/** The list's last row: makes a space on the computer. `tight`: right under the hibernated row. */
export function NewSpaceRow({ onPress, tight }: { onPress: () => void; tight: boolean }) {
  const colors = useColors();
  return (
    <View className={cn("px-4 pb-2", tight ? "pt-0" : "pt-4")}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="New space"
        accessibilityHint="Makes a space in a folder on the computer"
        onPress={onPress}
        android_ripple={{ color: colors["surface-3"], foreground: true }}
        className="min-h-11 flex-row items-center gap-2.5 overflow-hidden rounded-xl border border-border bg-surface px-3.5"
      >
        <Icon icon={Icons.Plus} size={16} tone="fg-muted" />
        <Text variant="label" tone="muted" className="flex-1" numberOfLines={1}>
          New space
        </Text>
      </Pressable>
    </View>
  );
}
