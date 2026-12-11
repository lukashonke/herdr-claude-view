// The phone-side copies of pictures (the picker's copy, the scaled and re-encoded one) live in the
// app's cache. A copy is deleted once nothing needs it any more: no draft holds it, no pending
// send shows it and no unfinished send keeps it to put back, which covers removing a picture,
// replacing it with its scaled copy, and a sent message whose bubble now shows the bridge's
// picture. Drafts live in memory only, so at start nothing needs the copies left from an earlier
// run, and the start-up sweep (startPictureCleanup in lib/pictureIo.ts) deletes those over an hour
// old. No React Native imports; the file deletion is injected. Tested in pictureFiles.test.ts.
import { chatUi } from "./chatStore";

/** Every picture file the chats still need: draft, pending and unfinished sends' pictures. */
export function picturesInUse(s: ReturnType<typeof chatUi.getState>): Set<string> {
  const uris = new Set<string>();
  for (const list of Object.values(s.pictures)) for (const p of list) uris.add(p.uri);
  for (const list of Object.values(s.pending)) for (const p of list) for (const pic of p.pictures ?? []) uris.add(pic.uri);
  for (const u of Object.values(s.unfinished)) for (const p of u.pictures) uris.add(p.uri);
  return uris;
}

/** The start-up sweep leaves copies younger than this: a launch can be Android restarting the
 *  app (killed for memory while the camera or picker was in front) to hand it a just-picked
 *  picture, whose copy is no draft's yet. */
export const SWEEP_MIN_AGE_MS = 60 * 60 * 1000;

/**
 * Whether the start-up sweep deletes a leftover copy: no chat needs it, nothing else shows it
 * (`held`), and it is older than SWEEP_MIN_AGE_MS. One of unknown age is kept. A copy kept now is
 * cleared at a later launch.
 */
export function sweepable(
  file: { uri: string; modified: number | null },
  used: ReadonlySet<string>,
  held: (uri: string) => boolean,
  now = Date.now(),
): boolean {
  if (used.has(file.uri) || held(file.uri) || file.modified === null) return false;
  return now - file.modified >= SWEEP_MIN_AGE_MS;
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
