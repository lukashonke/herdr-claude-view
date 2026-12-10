// Pictures from the phone: upload guards, storage, the send that pastes them, and the transcript
// side that tells the app which pictures in a prompt are its own.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, statSync, utimesSync, writeFileSync } from "fs";
import { join } from "path";
import { Attachments, MAX_ATTACHMENT, pasteText, sniff } from "../src/attachments.ts";
import { Transcript } from "../src/parse.ts";
import { agent, fakeHc, startMobile, tmp } from "./helpers.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]);
const GIF = new TextEncoder().encode("GIF89a\x01\x00\x01\x00");
const WEBP = new TextEncoder().encode("RIFF\x10\x00\x00\x00WEBPVP8 ");

describe("sniff", () => {
  test("reads the type from the first bytes", () => {
    expect([PNG, JPEG, GIF, WEBP].map(sniff)).toEqual(["png", "jpg", "gif", "webp"]);
    expect(sniff(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniff(new TextEncoder().encode("RIFF\x10\x00\x00\x00WAVEfmt "))).toBeNull();
    expect(sniff(new Uint8Array([0x89, 0x50]))).toBeNull();
    expect(sniff(new Uint8Array())).toBeNull();
  });
});

describe("Attachments", () => {
  test("saves under random ids, private, and finds them again", () => {
    const a = new Attachments(tmp());
    const one = a.save(PNG);
    const two = a.save(PNG);
    if (!one.ok || !two.ok) throw new Error("not saved");
    expect(one).toEqual({ ok: true, id: expect.stringMatching(/^[0-9a-f]{32}$/), bytes: PNG.length, type: "image/png" });
    expect(one.id).not.toBe(two.id);
    const found = a.find(one.id)!;
    expect(found).toEqual({ path: join(a.dir, `${one.id}.png`), type: "image/png" });
    expect(statSync(found.path).mode & 0o777).toBe(0o600);
    expect(statSync(a.dir).mode & 0o777).toBe(0o700);
    expect(a.idOf(found.path)).toBe(one.id);
    expect(readdirSync(a.dir).some((n) => n.endsWith(".part"))).toBe(false);
  });

  test("refuses what isn't a picture, or is too big, or doesn't fit", () => {
    const a = new Attachments(tmp(), { maxTotal: 40 });
    expect(a.save(new TextEncoder().encode("#!/bin/sh\nrm -rf ~"))).toMatchObject({ ok: false, status: 415 });
    const big = new Uint8Array(MAX_ATTACHMENT + 1);
    big.set(PNG);
    expect(a.save(big)).toMatchObject({ ok: false, status: 413 });
    expect(a.save(PNG).ok).toBe(true);
    expect(a.save(PNG).ok).toBe(true);
    expect(a.save(PNG)).toMatchObject({ ok: false, status: 507 });
  });

  test("ids: only its own format, only its own folder", () => {
    const a = new Attachments(tmp());
    for (const bad of ["../mobile-token", "x".repeat(32), "ABCDEF0123456789ABCDEF0123456789", "", "0".repeat(31)]) expect(a.find(bad)).toBeNull();
    expect(a.idOf(join(a.dir, "0123456789abcdef0123456789abcdef.png"))).toBe("0123456789abcdef0123456789abcdef");
    expect(a.idOf("/Users/demo/shop/0123456789abcdef0123456789abcdef.png")).toBeNull();
    expect(a.idOf(join(a.dir, "0123456789abcdef0123456789abcdef.svg"))).toBeNull();
    expect(a.idOf(join(a.dir, "sub", "0123456789abcdef0123456789abcdef.png"))).toBeNull();
  });

  test("forgets and deletes pictures after 7 days", () => {
    const a = new Attachments(tmp());
    const s = a.save(JPEG);
    if (!s.ok) throw new Error("not saved");
    const path = a.find(s.id)!.path;
    const old = (Date.now() - 7 * 24 * 3600 * 1000 - 1000) / 1000;
    utimesSync(path, old, old);
    expect(a.find(s.id)).toBeNull();
    writeFileSync(join(a.dir, "leftover.png.part"), "x");
    utimesSync(join(a.dir, "leftover.png.part"), old, old);
    a.sweep();
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(a.dir)).toEqual([]);
  });
});

describe("pasteText", () => {
  test("the paths alone on their own line, after a line break, then the text", () => {
    expect(pasteText(["/s/a.png", "/s/b.jpg"], "what is this?")).toBe("\n/s/a.png /s/b.jpg\nwhat is this?");
    expect(pasteText(["/s/a.png"], "  ")).toBe("\n/s/a.png");
    expect(pasteText([], "hi")).toBe("hi");
  });
});

describe("over HTTP", () => {
  const T = "hcv-test-nowhere-pics";
  const SHELL = "hcv-test-nowhere-pics-shell";
  const hc = fakeHc();
  let m: Awaited<ReturnType<typeof startMobile>>;
  const rule = "─".repeat(120);
  beforeAll(async () => {
    m = await startMobile(
      [agent(T, { status: { app: "claude-code", state: "done" } }), agent(SHELL, { status: null }), agent("hcv-test-nowhere-other", { status: { app: "claude-code", state: "done" } })],
      { writeAllow: [T, SHELL] },
    );
    hc.set(`get.${T}`, { address: T, state: "live", status: { app: "claude-code", state: "done" } });
    hc.set(`read.${T}`, { text: ["⏺ Done.", rule, "❯ ", rule, "  status"].join("\n") });
  });
  afterAll(() => {
    m.stop();
    hc.restore();
  });
  const upload = (id: string, body: Uint8Array, type = "image/png", headers: Record<string, string> = {}) =>
    fetch(`http://${m.base}/m/t/${id}/attach`, { method: "POST", headers: { ...m.auth, "content-type": type, ...headers }, body }).then(async (r) => [r.status, (await r.json()) as any] as const);

  test("upload: token, allowlist, Claude Code only, sniffed type, size", async () => {
    const [status, body] = await upload(T, PNG, "application/octet-stream");
    expect([status, body]).toEqual([200, { id: expect.stringMatching(/^[0-9a-f]{32}$/), bytes: PNG.length, type: "image/png" }]);
    expect(m.log.at(-1)).toMatch(new RegExp(`write ${T} attach \\(${PNG.length} bytes image/png\\): ok$`));
    // The header says PNG; the bytes say otherwise.
    expect((await upload(T, new TextEncoder().encode("<html><script>alert(1)</script>"), "image/png"))[0]).toBe(415);
    expect((await upload("hcv-test-nowhere-other", PNG))[0]).toBe(403);
    expect((await upload(SHELL, PNG))[0]).toBe(404); // not an agent terminal
    const r = await fetch(`http://${m.base}/m/t/${T}/attach`, { method: "POST", body: PNG });
    expect(r.status).toBe(401);
    const big = new Uint8Array(MAX_ATTACHMENT + 1);
    big.set(PNG);
    expect((await upload(T, big))[0]).toBe(413);
    expect((await upload(T, new Uint8Array()))[0]).toBe(400);
  });

  test("download: the bytes with their type; unknown ids 404; token required", async () => {
    const [, { id }] = await upload(T, JPEG);
    const r = await fetch(`http://${m.base}/m/attachments/${id}`, { headers: m.auth });
    expect([r.status, r.headers.get("content-type"), r.headers.get("x-content-type-options")]).toEqual([200, "image/jpeg", "nosniff"]);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(JPEG);
    expect((await fetch(`http://${m.base}/m/attachments/${id}`)).status).toBe(401);
    expect((await fetch(`http://${m.base}/m/attachments/${"0".repeat(32)}`, { headers: m.auth })).status).toBe(404);
    expect((await fetch(`http://${m.base}/m/attachments/..%2Fmobile-token`, { headers: m.auth })).status).toBe(404);
  });

  test("send: pastes the files' paths on their own line, then the text", async () => {
    const [, a] = await upload(T, PNG);
    const [, b] = await upload(T, GIF);
    hc.clear();
    expect(await m.post(`/m/t/${T}/send`, { text: "what is this?", attachments: [a.id, b.id] })).toEqual([200, { ok: true, working: false }]);
    const dir = join(m.dir, "attachments");
    expect(hc.calls().filter((c) => c[0] === "send")).toEqual([["send", "--json", "--", T, `\n${dir}/${a.id}.png ${dir}/${b.id}.gif\nwhat is this?`]]);
    expect(m.log.at(-1)).toMatch(new RegExp(`write ${T} send \\(2 pictures\\): ok$`));
    // Pictures alone are a message.
    hc.clear();
    expect((await m.post(`/m/t/${T}/send`, { text: "", attachments: [a.id] }))[0]).toBe(200);
    expect(hc.calls().filter((c) => c[0] === "send")[0]?.at(-1)).toBe(`\n${dir}/${a.id}.png`);
  });

  test("send: refuses bad, unknown and too many ids, and non-Claude terminals", async () => {
    const [, a] = await upload(T, PNG);
    hc.clear();
    expect((await m.post(`/m/t/${T}/send`, { text: "x", attachments: [a.id, a.id, a.id, a.id, a.id] }))[0]).toBe(400);
    expect((await m.post(`/m/t/${T}/send`, { text: "x", attachments: "nope" }))[0]).toBe(400);
    expect((await m.post(`/m/t/${T}/send`, { text: "x", attachments: [42] }))[0]).toBe(400);
    expect((await m.post(`/m/t/${T}/send`, { text: "", attachments: [] }))[0]).toBe(400);
    expect(await m.post(`/m/t/${T}/send`, { text: "x", attachments: [a.id, "f".repeat(32)] })).toEqual([404, { ok: false, reason: expect.stringContaining("attach it again") }]);
    expect((await m.post(`/m/t/${SHELL}/send`, { text: "x", attachments: [a.id] }))[0]).toBe(409);
    expect(hc.calls().filter((c) => c[0] === "send")).toEqual([]);
  });
});

describe("the transcript", () => {
  const dir = "/state/attachments";
  const A = "0123456789abcdef0123456789abcdef";
  const B = "fedcba9876543210fedcba9876543210";
  const idOf = (p: string) => (p.startsWith(`${dir}/`) ? (p.slice(dir.length + 1).match(/^([0-9a-f]{32})\./)?.[1] ?? null) : null);
  const img = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } };
  const prompt = (uuid: string, text: string, images: number) =>
    JSON.stringify({ type: "user", uuid, parentUuid: null, origin: { kind: "human" }, message: { role: "user", content: [{ type: "text", text }, ...Array(images).fill(img)] } });
  const sources = (uuid: string, parent: string, paths: string[]) =>
    JSON.stringify({ type: "user", uuid, parentUuid: parent, isMeta: true, message: { role: "user", content: paths.map((p) => ({ type: "text", text: `[Image: source: ${p}]` })) } });
  const users = (ops: any[]) => ops.filter((o) => o.op === "block" && o.block.kind === "user").map((o) => o.block);

  test("a prompt's pictures from the phone carry their ids; the markers leave the text", () => {
    const tr = new Transcript({ attachmentOf: idOf });
    const r = tr.push([prompt("u1", "[Image #1] [Image #2]what are these?", 2), sources("m1", "u1", [`${dir}/${A}.png`, `${dir}/${B}.jpg`])]);
    expect(users(r.ops)).toEqual([{ kind: "user", id: "u1", text: "what are these?", images: 2, attachments: [A, B] }]);
    expect(r.again).toEqual([]);
    expect(JSON.stringify(r.ops)).not.toContain("iVBOR");
  });

  test("pasted at the desktop: counted, no ids", () => {
    const tr = new Transcript({ attachmentOf: idOf });
    const r = tr.push([prompt("u1", "[Image #1]look", 1), sources("m1", "u1", ["/Users/demo/Desktop/shot.png"])]);
    expect(users(r.ops)).toEqual([{ kind: "user", id: "u1", text: "look", images: 1 }]);
    // A clipboard picture has no source line at all.
    expect(users(new Transcript({ attachmentOf: idOf }).push([prompt("u2", "[Image #3]", 1)]).ops)).toEqual([{ kind: "user", id: "u2", text: "", images: 1 }]);
  });

  test("the source line in a later read: the prompt is sent again, not stored twice", () => {
    const tr = new Transcript({ attachmentOf: idOf });
    const first = tr.push([prompt("u1", "[Image #1]hi", 1)]);
    expect(users(first.ops)[0]).not.toHaveProperty("attachments");
    const second = tr.push([sources("m1", "u1", [`${dir}/${A}.png`])]);
    expect(second.ops).toEqual([]);
    expect(users(second.again)).toEqual([{ kind: "user", id: "u1", text: "hi", images: 1, attachments: [A] }]);
    // The op stored from the first read is the same, now complete, block (history pages see it).
    expect(users(first.ops)[0].attachments).toEqual([A]);
  });

  test("without the matcher (the desktop page), nothing changes", () => {
    const r = new Transcript().push([prompt("u1", "[Image #1]hi", 1), sources("m1", "u1", [`${dir}/${A}.png`])]);
    expect(users(r.ops)).toEqual([{ kind: "user", id: "u1", text: "hi", images: 1 }]);
  });
});
