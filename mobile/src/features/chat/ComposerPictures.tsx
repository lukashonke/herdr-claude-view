// The composer's pictures: the attach button and its sheet (photos or camera), and the strip of
// thumbnails above the field, each with its upload state (a ring while it uploads, a retry mark
// when it failed) and a remove button.
import { Image } from "expo-image";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { cn } from "@/lib/cn";
import { haptic } from "@/lib/haptics";
import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { Icon, Icons, ListRow, Sheet } from "@/ui";
import { MAX_PICTURES, pictureLabel, type DraftPicture } from "./pictures";

export function AttachButton({ disabled, full, onPress }: { disabled: boolean; full: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add pictures"
      accessibilityHint={full ? `A message takes at most ${MAX_PICTURES} pictures` : undefined}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        haptic("tap");
        onPress();
      }}
      hitSlop={4}
      className="mb-1 size-9 items-center justify-center rounded-full active:bg-surface-3"
    >
      <Icon icon={Icons.ImagePlus} size={20} tone={disabled ? "fg-subtle" : "fg-muted"} />
    </Pressable>
  );
}

export type PictureSourceKind = "photos" | "camera";

export function AttachSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (from: PictureSourceKind) => void }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <View className="-mx-5 pb-1">
        <ListRow title="Choose from photos" leading={<Icon icon={Icons.Images} tone="fg-muted" />} className="px-5" onPress={() => onPick("photos")} />
        <ListRow title="Take a photo" leading={<Icon icon={Icons.Camera} tone="fg-muted" />} className="px-5" onPress={() => onPick("camera")} />
      </View>
    </Sheet>
  );
}

const THUMB = 64;

export function PictureStrip({ pictures, onRemove, onRetry }: { pictures: readonly DraftPicture[]; onRemove: (key: string) => void; onRetry: (key: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-2 px-2 pt-2">
      {pictures.map((p, i) => (
        <DraftThumb key={p.key} picture={p} index={i} count={pictures.length} onRemove={() => onRemove(p.key)} onRetry={() => onRetry(p.key)} />
      ))}
    </ScrollView>
  );
}

function DraftThumb({ picture: p, index, count, onRemove, onRetry }: { picture: DraftPicture; index: number; count: number; onRemove: () => void; onRetry: () => void }) {
  const colors = useColors();
  const failed = p.state.kind === "failed";
  const busy = p.state.kind === "preparing" || p.state.kind === "uploading";
  return (
    // Room for the remove button, which sits over the top-right corner.
    <View style={{ width: THUMB + 6, height: THUMB + 6, paddingTop: 6, paddingRight: 6 }}>
      <Pressable
        accessibilityRole={failed ? "button" : "image"}
        accessibilityLabel={pictureLabel(p, index, count)}
        accessibilityHint={failed ? "Double tap to try again" : undefined}
        disabled={!failed}
        onPress={() => {
          haptic("tap");
          onRetry();
        }}
        className={cn("overflow-hidden rounded-md border", failed ? "border-error" : "border-border")}
        style={{ width: THUMB, height: THUMB }}
      >
        <Image source={{ uri: p.uri }} style={{ width: "100%", height: "100%", backgroundColor: colors["surface-3"] }} contentFit="cover" transition={motion.fast} recyclingKey={p.key} />
        {(busy || failed) && (
          <View className="absolute inset-0 items-center justify-center" style={{ backgroundColor: colors.scrim }}>
            {p.state.kind === "uploading" ? (
              <ProgressRing progress={p.state.progress} />
            ) : p.state.kind === "preparing" ? (
              <ActivityIndicator size={18} color={colors["viewer-fg"]} />
            ) : (
              <Icon icon={Icons.RefreshCw} size={18} tone="viewer-fg" strokeWidth={2.2} />
            )}
          </View>
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={count > 1 ? `Remove picture ${index + 1}` : "Remove the picture"}
        hitSlop={11}
        onPress={() => {
          haptic("tap");
          onRemove();
        }}
        className="absolute right-0 top-0 size-[22px] items-center justify-center rounded-full border-2 border-surface-2 bg-fg"
      >
        <Icon icon={Icons.X} size={12} tone="fg-inverse" strokeWidth={2.6} />
      </Pressable>
    </View>
  );
}

const RING = 26;
const STROKE = 2.5;

function ProgressRing({ progress }: { progress: number }) {
  const colors = useColors();
  const r = (RING - STROKE) / 2;
  const c = 2 * Math.PI * r;
  return (
    <Svg width={RING} height={RING} style={{ transform: [{ rotate: "-90deg" }] }}>
      <Circle cx={RING / 2} cy={RING / 2} r={r} stroke={colors["viewer-control"]} strokeWidth={STROKE} fill="none" />
      <Circle
        cx={RING / 2}
        cy={RING / 2}
        r={r}
        stroke={colors["viewer-fg"]}
        strokeWidth={STROKE}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${c} ${c}`}
        strokeDashoffset={c * (1 - Math.max(0.04, progress))}
      />
    </Svg>
  );
}
