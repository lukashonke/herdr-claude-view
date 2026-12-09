// The hibernated spaces of the shown workspace, read-only: name, why it was put away, and when.
// Waking one happens in Herdr on the Mac.
import { ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { HibernatedSpace } from "@/client/protocol";
import { relativeTime, spokenTime } from "@/lib/time";
import { useNow } from "@/lib/useNow";
import { Icon, Icons, Sheet, Text } from "@/ui";
import { SpaceAvatar } from "./SpaceRows";
import { avatarLetter, type SpaceInfo } from "./spaces";

const asSpace = (h: HibernatedSpace): SpaceInfo => ({
  key: h.id,
  name: h.name,
  letter: avatarLetter(h.name),
  color: h.color,
  workspace: h.workspace,
  priority: 0,
  git: null,
  worktreeOf: null,
  order: 0,
  known: true,
});

export function HibernatedSheet({ open, spaces, onClose }: { open: boolean; spaces: readonly HibernatedSpace[]; onClose: () => void }) {
  const now = useNow();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return (
    <Sheet open={open} onClose={onClose} title="Hibernated spaces">
      <ScrollView style={{ maxHeight: height - insets.top - insets.bottom - 200 }} showsVerticalScrollIndicator={false}>
        {spaces.map((h) => (
          <View key={h.id} accessible accessibilityLabel={[h.name, h.reason || null, `hibernated ${spokenTime(h.at, now)}`].filter(Boolean).join(", ")} className="min-h-14 flex-row items-center gap-3 py-2">
            <View style={{ opacity: 0.6 }}>
              <SpaceAvatar space={asSpace(h)} size={26} outlined={false} />
            </View>
            <View className="min-w-0 flex-1">
              <Text weight="medium" numberOfLines={1}>
                {h.name}
              </Text>
              <Text variant="label" tone={h.reason ? "muted" : "subtle"} numberOfLines={2}>
                {h.reason || "No reason given"}
              </Text>
            </View>
            <Text variant="label" tone="subtle" className="self-start pt-0.5 tabular-nums">
              {relativeTime(h.at, now)}
            </Text>
          </View>
        ))}
      </ScrollView>
      <View className="mt-2 flex-row items-center gap-2 rounded-lg bg-surface-2 px-3.5 py-3">
        <Icon icon={Icons.Laptop} size={16} tone="fg-muted" />
        <Text variant="label" tone="muted" className="flex-1">
          Wake a space in Herdr on your Mac.
        </Text>
      </View>
    </Sheet>
  );
}
