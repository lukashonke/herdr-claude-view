// The phone-side copies of pictures (the picker's copy, the scaled and re-encoded one) live in the
// app's cache. A copy is deleted once nothing needs it any more: no draft holds it, no pending
// send shows it and no unfinished send keeps it to put back, which covers removing a picture, replacing it with its scaled copy, and a sent
// message whose bubble now shows the bridge's picture. Drafts live in memory only, so at start
// nothing needs any copy and the folders are emptied (sweepPictureFolders in lib/pictureIo.ts).
// No React Native imports; the file deletion is injected. Tested in pictureFiles.test.ts.
import { chatUi } from "./chatStore";

/** Every picture file the chats still need: draft pictures, pending sends' pictures and unfinished sends' pictures. */
export function picturesInUse(s: ReturnType<typeof chatUi.getState>): Set<string> {
  const uris = new Set<string>();
  for (const list of Object.values(s.pictures)) for (const p of list) uris.add(p.uri);
  for (const list of Object.values(s.pending)) for (const p of list) for (const pic of p.pictures ?? []) uris.add(pic.uri);
  for (const u of Object.values(s.unfinished)) for (const p of u.pictures) uris.add(p.uri);
  return uris;
}

/**
 * Delete each copy when the chats stop needing it. `ours`: the files this app made (its cache
 * folders), never a demo asset or anything else. The check waits `settleMs`, because a failed send
 * takes the pictures out of the pending bubble and puts them back into the draft in two steps.
 * Returns the stop function.
 */
export function deleteUnusedPictures(
  remove: (uri: string) => void,
  ours: (uri: string) => boolean,
  settleMs = 2000,
  timers: { setTimeout(fn: () => void, ms: number): unknown } = { setTimeout: (fn, ms) => setTimeout(fn, ms) },
): () => void {
  let used = picturesInUse(chatUi.getState());
  const unsubscribe = chatUi.subscribe((s) => {
    const now = picturesInUse(s);
    const dropped = [...used].filter((uri) => !now.has(uri) && ours(uri));
    used = now;
    if (!dropped.length) return;
    timers.setTimeout(() => {
      const still = picturesInUse(chatUi.getState());
      for (const uri of dropped) if (!still.has(uri)) remove(uri);
    }, settleMs);
  });
  return unsubscribe;
}
