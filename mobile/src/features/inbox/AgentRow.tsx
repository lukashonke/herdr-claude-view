// One agent in the list grouped by state (or not grouped): the space's avatar (or the program's
// glyph) with a state dot, title, `space · tab`, the status line, a ticking relative time and the
// unread dot. Helpers are indented under their parent with a tree guide. Rows grow with the text
// size; nothing in them has a fixed height.
import { memo } from "react";
import { Pressable, View } from "react-native";

import type { AgentSummary } from "@/client/protocol";
import { relativeTime, spokenTime } from "@/lib/time";
import { useColors } from "@/theme/appearance";
import { Icon, Icons, Text, type IconComponent } from "@/ui";
import { AgentDot } from "./AgentDot";
import { placeLine, statusLine, type PriorityLook, type Range, type SearchMatch } from "./model";
import { Highlight } from "./Highlight";
import type { Density } from "./options";
import { SpaceAvatar, StatusText } from "./SpaceRows";
import { NO_SPACE, type SpaceInfo } from "./spaces";

/** Geometry shared with the helpers toggle row and the skeleton, so the tree lines meet. */
export const ROW = {
  gutter: 16,
  icon: 34,
  helperIcon: 28,
  /** Left edge of a helper's icon, from the row's left edge. */
  helperInset: 16 + 34 / 2 + 12,
  /** x of the tree guide (the parent icon's center). */
  guideX: 16 + 34 / 2,
} as const;

export function programIcon(program: string): IconComponent {
  if (program === "claude-code") return Icons.Sparkle;
  if (program === "codex") return Icons.CodeXml;
  return Icons.Terminal;
}

/** The space's avatar, or the program's glyph (avatars off, or no space), with the state dot. */
export function ProgramIcon({ agent, size, ring, space, outlined = false }: { agent: Pick<AgentSummary, "program" | "state">; size: number; ring: string; space?: SpaceInfo | null; outlined?: boolean }) {
  const dot = size >= 32 ? 10 : 9;
  return (
    <View style={{ width: size, height: size }}>
      {space && space !== NO_SPACE ? (
        <SpaceAvatar space={space} size={size} outlined={outlined} />
      ) : (
        <View className="flex-1 items-center justify-center rounded-[10px] bg-surface-2">
          <Icon icon={programIcon(agent.program)} size={size >= 32 ? 18 : 16} tone="fg-muted" />
        </View>
      )}
      <View
        style={{ position: "absolute", right: -3, bottom: -3, padding: 2, borderRadius: dot, backgroundColor: ring }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <AgentDot agent={agent} size={dot} />
      </View>
    </View>
  );
}

export interface AgentRowProps {
  agent: AgentSummary;
  depth: 0 | 1;
  /** Draws the guide down from this parent's icon to its helpers. */
  hasHelpers: boolean;
  lastHelper: boolean;
  /** Hide `space · tab` (a helper in the same place as its parent). */
  hidePlace: boolean;
  match: SearchMatch | null;
  selected: boolean;
  now: number;
  /** The space's avatar instead of the program glyph; null: the glyph. */
  space: SpaceInfo | null;
  look: PriorityLook;
  preview: boolean;
  density: Density;
  onPress: (agent: AgentSummary) => void;
  onLongPress: (agent: AgentSummary) => void;
}

export const AgentRow = memo(function AgentRow({ agent, depth, hasHelpers, lastHelper, hidePlace, match, selected, now, space, look, preview, density, onPress, onLongPress }: AgentRowProps) {
  const colors = useColors();
  const bg = selected ? colors["accent-soft"] : colors.screen;
  const helper = depth === 1;
  const compact = density === "compact";
  const status = statusLine(agent, { preview });
  const place = placeLine(agent);
  // A search that hit only the folder shows the folder instead of the place, highlighted.
  const showCwd = !!match && match.cwd.length > 0 && match.title.length === 0 && match.place.length === 0 && !!agent.cwd;
  // Compact rows drop the place line unless a search hit it.
  const placeText = showCwd ? agent.cwd : hidePlace || (compact && !match?.place.length) ? null : place;
  const padY = compact ? 6 : 10;
  const placeRanges: Range[] = showCwd ? match!.cwd : (match?.place ?? []);
  const time = relativeTime(agent.since, now);

  // A pressed tint instead of the native ripple: when a sideways swipe takes over, React Native
  // ends the press and the tint goes, while a ripple would stay drawn over the sliding row.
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
      style={({ pressed }) => ({ backgroundColor: pressed && !selected ? colors["surface-2"] : bg, paddingTop: padY, paddingBottom: padY })}
      className="flex-row gap-3 pr-4"
    >
      {/* Tree guide: down from a parent's icon; through and into each helper. */}
      {hasHelpers && <View pointerEvents="none" style={{ position: "absolute", left: ROW.guideX, top: padY + ROW.icon + 4, bottom: 0, width: 1, backgroundColor: colors["border-strong"] }} />}
      {helper && (
        <>
          <View pointerEvents="none" style={{ position: "absolute", left: ROW.guideX, top: 0, height: lastHelper ? padY + ROW.helperIcon / 2 : undefined, bottom: lastHelper ? undefined : 0, width: 1, backgroundColor: colors["border-strong"] }} />
          <View pointerEvents="none" style={{ position: "absolute", left: ROW.guideX, top: padY + ROW.helperIcon / 2, width: ROW.helperInset - ROW.guideX - 4, height: 1, backgroundColor: colors["border-strong"] }} />
        </>
      )}
      <View style={{ marginLeft: helper ? ROW.helperInset : ROW.gutter, opacity: look.dim ? 0.5 : 1 }}>
        <ProgramIcon agent={agent} size={helper ? ROW.helperIcon : ROW.icon} ring={bg} space={space} outlined={look.outlined} />
      </View>
      <View className="min-w-0 flex-1" style={{ opacity: look.dim ? 0.5 : 1 }}>
        <View className="flex-row items-center gap-1.5">
          <Highlight text={agent.title} ranges={match?.title ?? []} weight={agent.unread ? "semibold" : "medium"} variant={helper ? "label" : "body"} className="shrink" />
          {agent.pinned && <Icon icon={Icons.Pin} size={12} tone="fg-subtle" />}
          <View className="flex-1" />
          <Text variant="caption" tone={agent.unread ? "default" : "subtle"} className="tabular-nums" numberOfLines={1}>
            {time}
          </Text>
        </View>
        <View className="flex-row items-center gap-2">
          <View className="min-w-0 flex-1">
            {!!placeText && <Highlight text={placeText} ranges={placeRanges} variant="caption" tone="subtle" mono={showCwd} />}
            <StatusText status={status} variant={helper ? "caption" : "label"} />
          </View>
          <View className="w-2 items-center self-start pt-1.5">{agent.unread && <View accessibilityElementsHidden className="size-2 rounded-full bg-accent" />}</View>
        </View>
      </View>
    </Pressable>
  );
});

/** The "3 helpers" fold toggle under a parent. */
export function HelpersToggle({ total, hidden, collapsed, onPress }: { total: number; hidden: number; collapsed: boolean; onPress: () => void }) {
  const colors = useColors();
  const label = collapsed ? (hidden === total ? `${total} ${total === 1 ? "helper" : "helpers"}` : `${hidden} more ${hidden === 1 ? "helper" : "helpers"}`) : `Hide ${total === 1 ? "helper" : "helpers"}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: !collapsed }}
      onPress={onPress}
      android_ripple={{ color: colors["surface-3"], foreground: true }}
      hitSlop={{ top: 4, bottom: 4 }}
      className="min-h-9 flex-row items-center gap-3 pr-4"
      style={{ paddingLeft: ROW.helperInset }}
    >
      {/* The guide runs on while helper rows follow (open, or helpers that need you surfaced). */}
      <View pointerEvents="none" style={{ position: "absolute", left: ROW.guideX, top: 0, bottom: collapsed && hidden === total ? "50%" : 0, width: 1, backgroundColor: colors["border-strong"] }} />
      {collapsed && <View pointerEvents="none" style={{ position: "absolute", left: ROW.guideX, top: "50%", width: ROW.helperInset - ROW.guideX - 4, height: 1, backgroundColor: colors["border-strong"] }} />}
      {/* Over the helpers' icons, so the label lines up with their titles. */}
      <View className="items-center" style={{ width: ROW.helperIcon }}>
        <Icon icon={collapsed ? Icons.ChevronRight : Icons.ChevronDown} size={16} tone="fg-muted" />
      </View>
      <Text variant="label" weight="medium" tone="muted">
        {label}
      </Text>
    </Pressable>
  );
}
