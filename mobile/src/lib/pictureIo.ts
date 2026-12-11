// The phone's side of sending pictures: picking them (photos or camera), preparing them (scale
// down, re-encode) and uploading a file's bytes. The rules live in features/chat/pictures.ts.
import { Directory, File, Paths, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";

import type { UploadRequest } from "@/client/bridge";
import { chatUi } from "@/features/chat/chatStore";
import { deleteUnusedPictures, picturesInUse, sweepable } from "@/features/chat/pictureFiles";
import { firstEncoding, fitLongEdge, mimeOf, needsJpeg, sendAsIs, JPEG_QUALITY, type Encoding, type PickedPicture } from "@/features/chat/pictures";
import type { PictureWork } from "@/features/chat/uploads";

const UPLOAD_TIMEOUT_MS = 120_000;

/** Send a file's raw bytes as the request body, reporting progress. */
export async function uploadFile(req: UploadRequest): Promise<{ status: number; body: string }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const task = new File(req.fileUri).createUploadTask(req.url, {
      httpMethod: "POST",
      uploadType: UploadType.BINARY_CONTENT,
      mimeType: req.contentType,
      headers: { ...req.headers, "Content-Type": req.contentType },
      onProgress: ({ bytesSent, totalBytes }) => req.onProgress?.(bytesSent, totalBytes),
      sessionType: "foreground",
      signal: abort.signal,
    });
    const res = await task.uploadAsync();
    return { status: res.status, body: res.body };
  } catch (e) {
    throw abort.signal.aborted ? new Error("the bridge did not answer in time") : e;
  } finally {
    clearTimeout(timer);
  }
}

export type PickResult = { ok: true; pictures: PickedPicture[] } | { ok: false; reason: string } | { ok: false; reason: null };

const fromAsset = (a: ImagePicker.ImagePickerAsset): PickedPicture => ({
  uri: a.uri,
  width: a.width,
  height: a.height,
  type: a.mimeType ?? null,
  bytes: a.fileSize ?? null,
});

/** Let the person choose up to `limit` pictures from their photos. `reason: null`: they cancelled. */
export async function pickFromPhotos(limit: number): Promise<PickResult> {
  try {
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: limit > 1,
      selectionLimit: limit,
      orderedSelection: true,
      quality: 1,
      exif: false,
    });
    if (r.canceled) return { ok: false, reason: null };
    return { ok: true, pictures: r.assets.filter((a) => !a.type || a.type === "image").map(fromAsset) };
  } catch {
    return { ok: false, reason: "Couldn't open your photos" };
  }
}

/** Take one photo with the camera. `reason: null`: they cancelled. */
export async function takePhoto(): Promise<PickResult> {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return { ok: false, reason: "Herdr Chat may not use the camera. Allow it in the phone's settings." };
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1, exif: false });
    if (r.canceled) return { ok: false, reason: null };
    return { ok: true, pictures: r.assets.map(fromAsset) };
  } catch {
    return { ok: false, reason: "Couldn't open the camera" };
  }
}

/** Scale a picked picture down to the long edge and re-encode it: PNG stays PNG while it is small. */
export async function preparePicture(p: PickedPicture): Promise<{ uri: string; width: number; height: number; type: string; bytes: number }> {
  if (sendAsIs(p.type)) return { uri: p.uri, width: p.width, height: p.height, type: p.type ?? "image/gif", bytes: p.bytes ?? new File(p.uri).size };
  const context = ImageManipulator.manipulate(p.uri);
  const size = fitLongEdge(p.width, p.height);
  if (size) context.resize(size);
  const image = await context.renderAsync();
  try {
    const save = async (enc: Encoding) => {
      const out = await image.saveAsync({ format: enc.format === "png" ? SaveFormat.PNG : SaveFormat.JPEG, compress: enc.compress });
      return { uri: out.uri, width: out.width, height: out.height, type: mimeOf(enc), bytes: new File(out.uri).size };
    };
    const enc = firstEncoding(p.type);
    const first = await save(enc);
    if (!needsJpeg(enc, first.bytes)) return first;
    const jpeg = await save({ format: "jpeg", compress: JPEG_QUALITY });
    deletePictureFile(first.uri);
    return jpeg;
  } finally {
    image.release();
    context.release();
  }
}

// The folders the picker and the image module write their copies to (in the app's cache).
const PICTURE_FOLDERS = ["ImagePicker", "ImageManipulator"];

function pictureFolders(): Directory[] {
  return PICTURE_FOLDERS.map((name) => new Directory(Paths.cache, name));
}

/** Whether a file is one of this app's picture copies (never a demo asset or a user's file). */
export function isPictureCopy(uri: string): boolean {
  return pictureFolders().some((d) => uri.startsWith(d.uri));
}

function deletePictureFile(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // Already gone, or the cache was cleared under us: nothing to do.
  }
}

/** Preparing pictures for the composer's uploads; `discard` deletes only this app's own copies. */
export const pictureWork: PictureWork = {
  prepare: preparePicture,
  discard: (uri) => {
    if (isPictureCopy(uri)) deletePictureFile(uri);
  },
};

/**
 * Mount once at the root: deletes copies nobody needs as they drop out of drafts and pending
 * sends, and at start the copies left from an earlier run (drafts live in memory only) that are
 * over an hour old (see sweepable). A copy a draft still holds (a development reload) is kept,
 * and so is one `held` names: a file something
 * else still shows (the demo's "uploaded" pictures). Returns the stop function.
 */
export function startPictureCleanup(held: (uri: string) => boolean = () => false): () => void {
  const used = picturesInUse(chatUi.getState());
  for (const dir of pictureFolders()) {
    try {
      if (!dir.exists) continue;
      for (const entry of dir.list())
        if (entry instanceof File && sweepable({ uri: entry.uri, modified: entry.modificationTime }, used, held)) deletePictureFile(entry.uri);
    } catch {
      // A folder we can't read is left for Android to trim.
    }
  }
  return deleteUnusedPictures(deletePictureFile, (uri) => isPictureCopy(uri) && !held(uri));
}
