// Getting picked pictures onto the bridge: prepare (scale, re-encode), then upload, writing each
// picture's state into the chat's draft. It runs outside any screen, so it goes on when the person
// leaves the chat; a picture removed meanwhile is simply not written back. Tested in uploads.test.ts.
import type { Connection, PictureFile } from "@/client/connection";
import { addPicture, getPictures, updatePicture, type ChatKey } from "./chatStore";
import { progressStep, roomFor, type DraftPicture, type PickedPicture } from "./pictures";

/** Scales and re-encodes a picked picture (the platform's image module). */
export type Prepare = (picked: PickedPicture) => Promise<PictureFile & { width: number; height: number }>;

let seq = 0;
const newKey = () => `pic${Date.now().toString(36)}${(++seq).toString(36)}`;

/** Put picked pictures into the draft (as many as fit) and start getting them onto the bridge. */
export function attachPictures(connection: Pick<Connection, "attach">, key: ChatKey, terminal: string, picked: readonly PickedPicture[], prepare: Prepare): number {
  const fit = picked.slice(0, roomFor(getPictures(key)));
  for (const p of fit) {
    const picture: DraftPicture = { key: newKey(), uri: p.uri, width: p.width, height: p.height, type: p.type ?? "", bytes: p.bytes ?? 0, prepared: false, state: { kind: "preparing" } };
    addPicture(key, picture);
    void run(connection, key, terminal, picture, prepare);
  }
  return fit.length;
}

/** Try a failed picture again: from the upload when it was prepared, else from the start. */
export function retryPicture(connection: Pick<Connection, "attach">, key: ChatKey, terminal: string, pictureKey: string, prepare: Prepare) {
  const p = getPictures(key).find((x) => x.key === pictureKey);
  if (!p || p.state.kind !== "failed") return;
  const state = p.prepared ? ({ kind: "uploading", progress: 0 } as const) : ({ kind: "preparing" } as const);
  updatePicture(key, pictureKey, { state });
  void run(connection, key, terminal, { ...p, state }, prepare);
}

async function run(connection: Pick<Connection, "attach">, key: ChatKey, terminal: string, p: DraftPicture, prepare: Prepare) {
  let file: PictureFile = { uri: p.uri, type: p.type, bytes: p.bytes };
  if (!p.prepared) {
    try {
      const out = await prepare({ uri: p.uri, width: p.width, height: p.height, type: p.type || null, bytes: p.bytes || null });
      file = { uri: out.uri, type: out.type, bytes: out.bytes };
      updatePicture(key, p.key, { uri: out.uri, width: out.width, height: out.height, type: out.type, bytes: out.bytes, prepared: true, state: { kind: "uploading", progress: 0 } });
    } catch {
      updatePicture(key, p.key, { state: { kind: "failed", reason: "Couldn't read the picture on this phone" } });
      return;
    }
  }
  let shown = 0;
  const r = await connection
    .attach(terminal, file, (fraction) => {
      const step = progressStep(fraction);
      if (step === shown) return;
      shown = step;
      updatePicture(key, p.key, { state: { kind: "uploading", progress: step } });
    })
    .catch((e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : "The upload failed" }));
  updatePicture(key, p.key, { state: r.ok ? { kind: "ready", id: r.picture.id } : { kind: "failed", reason: r.reason } });
}
