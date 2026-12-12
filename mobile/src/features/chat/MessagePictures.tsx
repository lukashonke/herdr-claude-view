// The pictures of a message in the feed, as square tiles above its bubble. A tap opens them full
// screen. Pictures pasted at the desktop, and ones that can't load, show a quiet placeholder.
import { Image } from "expo-image";
import { useContext, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import type { PictureSource } from "@/client/connection";
import { useConnection } from "@/state/connect";
import { useColors } from "@/theme/appearance";
import { motion } from "@/theme/tokens";
import { Icon, Icons } from "@/ui";
import { FeedContext } from "./feedContext";
import { openPictures } from "./PictureViewer";

/** One picture fills a bigger tile; more than one go in a row (two rows for four). */
const ONE = 168;
const MANY = 104;
const GAP = 6;

type Tile = { kind: "picture"; source: PictureSource | null } | { kind: "pasted" };

/** Pictures sent from the phone (`ids` on the bridge, or `local` files of a send on its way) and
 *  `pasted` ones from the desktop; at the `start` side, the ones an agent made, read or named. */
export function MessagePictures({ ids = [], local = [], pasted = 0, dim, align = "end" }: { ids?: readonly string[]; local?: readonly { uri: string }[]; pasted?: number; dim?: boolean; align?: "start" | "end" }) {
  const connection = useConnection();
  const { chat } = useContext(FeedContext);
  const idKey = ids.join(" ");
  const localKey = local.map((p) => p.uri).join(" ");
  // A new source object makes the image load again: keep them while the pictures are the same.
  const sources = useMemo<(PictureSource | null)[]>(
    () => [...ids.map((id) => connection?.pictureSource(id) ?? null), ...local.map((p) => ({ uri: p.uri }))],
    [connection, idKey, localKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const tiles: Tile[] = [...sources.map((source) => ({ kind: "picture" as const, source })), ...Array.from({ length: pasted }, () => ({ kind: "pasted" as const }))];
  if (!tiles.length) return null;
  const size = tiles.length === 1 ? ONE : MANY;
  const count = tiles.length;
  return (
    <>
      <View className="flex-row flex-wrap" style={{ gap: GAP, justifyContent: align === "end" ? "flex-end" : "flex-start", maxWidth: count === 4 ? MANY * 2 + GAP : undefined, opacity: dim ? 0.7 : 1 }}>
        {tiles.map((t, i) => {
          const label = count > 1 ? `Picture ${i + 1} of ${count}` : "Picture";
          return t.kind === "pasted" ? (
            <Placeholder key={i} size={size} label={`${label}, pasted at the computer`} pasted />
          ) : (
            <PictureTile key={i} source={t.source} size={size} label={label} onPress={() => openPictures(sources, i, chat)} />
          );
        })}
      </View>
    </>
  );
}

function PictureTile({ source, size, label, onPress }: { source: PictureSource | null; size: number; label: string; onPress: () => void }) {
  const colors = useColors();
  const [failed, setFailed] = useState(!source);
  if (failed) return <Placeholder size={size} label={`${label}, couldn't load`} />;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={label}
      accessibilityHint="Opens it full screen"
      onPress={onPress}
      className="overflow-hidden rounded-lg border border-border active:opacity-80"
      style={{ width: size, height: size }}
    >
      <Image source={source} style={{ width: "100%", height: "100%", backgroundColor: colors["surface-2"] }} contentFit="cover" transition={motion.fast} onError={() => setFailed(true)} />
    </Pressable>
  );
}

function Placeholder({ size, label, pasted }: { size: number; label: string; pasted?: boolean }) {
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} className="items-center justify-center rounded-lg border border-border bg-surface-2" style={{ width: size, height: size }}>
      <Icon icon={pasted ? Icons.Image : Icons.ImageOff} size={22} tone="fg-subtle" />
    </View>
  );
}
