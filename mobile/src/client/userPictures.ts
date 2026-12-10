// The pictures in a user message, as the bridge reports them: `attachments` holds the ids of the
// ones sent from the phone (loadable through Connection.pictureSource), and `images` counts all
// of them, so the rest were pasted at the desktop and can only be shown as a placeholder.
import type { Block } from "./protocol";

type UserBlock = Extract<Block, { kind: "user" }>;

/** A user block as the 0.4.0 bridge sends it. */
export type UserBlockWithPictures = UserBlock & { attachments?: readonly string[] };

export interface UserPictures {
  /** Ids of pictures sent from the phone, in order. */
  ids: readonly string[];
  /** Pictures pasted at the desktop: there is nothing to load for them. */
  pasted: number;
}

const NONE: UserPictures = { ids: [], pasted: 0 };

export function userPictures(b: UserBlock): UserPictures {
  const raw = (b as UserBlockWithPictures).attachments;
  const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  const pasted = Math.max(0, (Number.isFinite(b.images) ? b.images : 0) - ids.length);
  return ids.length || pasted ? { ids, pasted } : NONE;
}
