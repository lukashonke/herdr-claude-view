// Pictures attached to a message: how a picked picture is prepared for upload, its upload state,
// and what they mean for Send. Pure; tested in pictures.test.ts.

/** The bridge takes at most this many pictures per message. */
export const MAX_PICTURES = 4;
/** A bigger picture is scaled down so its long edge is this many pixels. */
export const LONG_EDGE = 2000;
/** A screenshot stays PNG (sharp text) up to this size; bigger ones go as JPEG. */
export const PNG_KEEP_BYTES = 1_500_000;
/** JPEG quality for photos and big screenshots. */
export const JPEG_QUALITY = 0.82;

export type PictureState =
  /** Being scaled down and re-encoded on the phone. */
  | { kind: "preparing" }
  /** Going to the bridge; `progress` 0..1. */
  | { kind: "uploading"; progress: number }
  /** On the bridge, under `id`: a send can carry it. */
  | { kind: "ready"; id: string }
  | { kind: "failed"; reason: string };

/** A picture in a chat's draft. */
export interface DraftPicture {
  /** Local id, stable while the picture is in the draft. */
  key: string;
  /** The prepared file once ready to upload; the picked one while preparing. */
  uri: string;
  width: number;
  height: number;
  /** MIME type of `uri`. */
  type: string;
  bytes: number;
  /** Scaled and re-encoded: `uri` is the file to upload. A retry after a failed preparation starts over. */
  prepared: boolean;
  state: PictureState;
}

/** A picture as the picker or camera hands it over. */
export interface PickedPicture {
  uri: string;
  width: number;
  height: number;
  type: string | null;
  bytes: number | null;
}

/** GIFs go as they are: re-encoding would drop their animation. Everything else is re-encoded,
 *  which also drops the camera's location and other metadata. */
export const sendAsIs = (type: string | null | undefined) => type === "image/gif";

/** The size to scale to so the long edge is at most `max`; null when it already fits. */
export function fitLongEdge(width: number, height: number, max = LONG_EDGE): { width: number; height: number } | null {
  const long = Math.max(width, height);
  if (!(long > max) || width <= 0 || height <= 0) return null;
  const k = max / long;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

export type Encoding = { format: "png" | "jpeg"; compress: number };

/** The first encoding to try: PNG for PNG sources (screenshots), JPEG for everything else. */
export function firstEncoding(sourceType: string | null | undefined): Encoding {
  return sourceType === "image/png" ? { format: "png", compress: 1 } : { format: "jpeg", compress: JPEG_QUALITY };
}

/** Whether a prepared picture should be encoded again as JPEG: a PNG that came out too big. */
export function needsJpeg(enc: Encoding, bytes: number): boolean {
  return enc.format === "png" && bytes > PNG_KEEP_BYTES;
}

export const mimeOf = (enc: Encoding) => (enc.format === "png" ? "image/png" : "image/jpeg");

/**
 * Why the pictures keep a message from going, or null. Shown under the field while Send is off,
 * so the person knows what to wait for or fix.
 */
export function pictureHold(pictures: readonly DraftPicture[]): string | null {
  if (pictures.some((p) => p.state.kind === "failed")) {
    return pictures.length === 1 ? "The picture didn't upload. Tap it to try again, or remove it." : "A picture didn't upload. Tap it to try again, or remove it.";
  }
  const busy = pictures.filter((p) => p.state.kind === "preparing" || p.state.kind === "uploading").length;
  if (busy) return busy === 1 ? "Waiting for the picture to upload" : `Waiting for ${busy} pictures to upload`;
  return null;
}

/** There is something to send (text or a picture) and no picture holds it back. */
export function hasMessage(text: string, pictures: readonly DraftPicture[]): boolean {
  return (text.trim().length > 0 || pictures.length > 0) && pictureHold(pictures) === null;
}

/** The bridge ids to send with the message, in the draft's order. */
export function attachmentIds(pictures: readonly DraftPicture[]): string[] {
  return pictures.flatMap((p) => (p.state.kind === "ready" ? [p.state.id] : []));
}

/** How many more pictures the draft can take. */
export const roomFor = (pictures: readonly DraftPicture[]) => Math.max(0, MAX_PICTURES - pictures.length);

/** Upload progress worth showing: in steps of 5 %, so the store isn't written for every chunk. */
export function progressStep(fraction: number): number {
  if (!Number.isFinite(fraction)) return 0;
  return Math.min(1, Math.max(0, Math.floor(fraction * 20) / 20));
}

/** What a screen reader says for a picture in the draft. */
export function pictureLabel(p: DraftPicture, index: number, count: number): string {
  const which = count > 1 ? `Picture ${index + 1} of ${count}` : "Picture";
  switch (p.state.kind) {
    case "preparing":
      return `${which}, getting ready`;
    case "uploading":
      return `${which}, uploading, ${Math.round(p.state.progress * 100)} percent`;
    case "ready":
      return `${which}, ready to send`;
    case "failed":
      return `${which}, didn't upload: ${p.state.reason}`;
  }
}

/** Whether the composer offers adding pictures: only on a bridge that takes them (the "pictures"
 *  feature), with room left, while a message could go. */
export function attachAllowed(o: { feature: boolean; closed: boolean; offline: boolean; pictures: readonly DraftPicture[] }): boolean {
  return o.feature && !o.closed && !o.offline && roomFor(o.pictures) > 0;
}
