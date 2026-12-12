// Pictures an agent made, read or named, as blocks of the chat. Invented files in a temp folder.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import type { Op } from "../src/parse.ts";
import { AntigravityTranscript } from "../src/antigravity.ts";
import { CodexTranscript } from "../src/codex.ts";
import { MAX_PER_BLOCK, PictureOps, Shown, pathsIn } from "../src/pictures.ts";
import { agent, startMobile, tmp } from "./helpers.ts";

const dir = tmp();
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
const file = (name: string, bytes: Uint8Array | string = PNG) => {
  const p = join(dir, name);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, bytes);
  return p;
};
const text = (id: string, t: string): Op => ({ op: "block", block: { kind: "text", id, text: t } });
const tool = (id: string, name: string, input: Record<string, unknown>): Op => ({ op: "block", block: { kind: "tool", id, name, input } });
const result = (id: string, t = "", isError = false): Op => ({ op: "result", id, text: t, isError });
const pictures = (ops: Op[]) => ops.flatMap((o) => (o.op === "block" && o.block.kind === "text" && o.block.pictures ? [[o.block.id, o.block.text, o.block.pictures.length]] : []));

describe("picture paths in a text", () => {
  test("absolute, home, relative and file URLs; markdown and code marks around them", () => {
    expect(pathsIn("Saved /w/out/a.png and `~/b.JPG`, see ![it](art/c.webp) or file:///w/d%20e.gif. Also ./f.jpeg")).toEqual(["/w/out/a.png", "~/b.JPG", "art/c.webp", "/w/d%20e.gif", "./f.jpeg"]);
    expect(pathsIn("/w/a.png twice: /w/a.png")).toEqual(["/w/a.png"]);
  });

  test("not a web address, and not part of a longer name", () => {
    expect(pathsIn("https://example.com/a.png and http://x.test/img/b.jpg")).toEqual([]);
    expect(pathsIn("a.png.bak, a.pngx, *.png")).toEqual([]);
  });
});

describe("which files are pictures", () => {
  test("a picture by its bytes, at any spelling of its path; the same id for the same file", () => {
    const shown = new Shown();
    const p = file("one/a.png");
    const id = shown.idOf(p)!;
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(shown.idOf(`file://${p}`)).toBe(id);
    expect(shown.idOf("one/a.png", dir)).toBe(id);
    expect(shown.idOf("./one/../one/a.png", dir)).toBe(id);
    expect(shown.find(id)).toEqual({ path: expect.stringMatching(/one\/a\.png$/), type: "image/png" });
    expect(shown.find(shown.idOf(file("b.jpg", JPG))!)!.type).toBe("image/jpeg");
  });

  test("not: a missing file, a relative path without a folder, text named .png, another kind of file, an unknown id", () => {
    const shown = new Shown();
    expect(shown.idOf(join(dir, "missing.png"))).toBeNull();
    expect(shown.idOf("one/a.png")).toBeNull();
    expect(shown.idOf(file("fake.png", "not a picture"))).toBeNull();
    expect(shown.idOf(file("notes.txt", PNG))).toBeNull();
    expect(shown.idOf(dir)).toBeNull();
    expect(shown.find("0".repeat(32))).toBeNull();
  });

  test("a picture that stopped being one is no longer served", () => {
    const shown = new Shown();
    const p = file("gone.png");
    const id = shown.idOf(p)!;
    writeFileSync(p, "secret text now");
    expect(shown.find(id)).toBeNull();
    rmSync(p);
    expect(shown.find(id)).toBeNull();
  });
});

describe("pictures added to a conversation", () => {
  const ops = (cwd?: string) => new PictureOps(new Shown(), () => cwd);

  test("a reply carries the pictures it names; one without any passes untouched", () => {
    const a = file("r/a.png");
    file("r/b.png");
    const plain = text("t2", "No pictures here, only /w/missing.png");
    const out = ops(join(dir, "r")).add([text("t1", `Done: ${a} and b.png and ${a}`), plain]);
    expect(pictures(out)).toEqual([["t1", `Done: ${a} and b.png and ${a}`, 2]]);
    expect(out[1]).toBe(plain);
  });

  test("an image the agent read follows its call's result; a failed read and other files don't", () => {
    const a = file("v/a.png");
    const o = ops();
    const out = o.add([tool("c1", "Read", { file_path: a }), tool("c2", "Read", { file_path: join(dir, "v/x.ts") }), tool("c3", "Read", { file_path: a })]);
    expect(out).toHaveLength(3);
    const later = o.add([result("c1"), result("c2", "code"), result("c3", "denied", true), result("c1")]);
    expect(later.map((x) => (x.op === "block" ? x.block.id : x.op))).toEqual(["result", "c1:pictures", "result", "result", "result"]);
    expect(pictures(later)).toEqual([["c1:pictures", "", 1]]);
  });

  test("a generated image: where its result says it was saved", () => {
    const a = file("g/made.jpg", JPG);
    const out = ops().add([tool("g1", "ImageGen", { prompt: "A hut" }), result("g1", `Duration: 22s\nGenerated image is saved at ${a}.`), tool("b1", "Bash", { command: "ls" }), result("b1", a)]);
    expect(pictures(out)).toEqual([["g1:pictures", "", 1]]); // a command that prints a path is not a picture
  });

  test(`at most ${MAX_PER_BLOCK} under one message; a reset forgets the calls it waited on`, () => {
    const many = Array.from({ length: MAX_PER_BLOCK + 3 }, (_, i) => file(`m/${i}.png`, Uint8Array.from([...PNG, i])));
    const o = ops();
    expect(pictures(o.add([text("t", many.join(" "))]))).toEqual([["t", many.join(" "), MAX_PER_BLOCK]]);
    o.add([tool("c1", "Read", { file_path: many[0] })]);
    o.reset();
    expect(pictures(o.add([result("c1")]))).toEqual([]);
  });
});

describe("the agents' own records", () => {
  test("Codex: a generated image is a call with its prompt, without the picture's bytes; an image it viewed is a Read", () => {
    const saved = file("codex/gen.png");
    const viewed = file("codex/view.png");
    const line = (item: object, n: number) => JSON.stringify({ timestamp: "2026-12-01T10:00:00Z", ordinal: n, type: "event_msg", payload: { type: "item_completed", item } });
    const lines = [
      line({ type: "Extension", kind: "image_gen.generation", id: "g1", status: "completed", revisedPrompt: "A lumber camp", result: "iVBORw0KGgo".repeat(500), savedPath: saved, failure: null }, 1),
      line({ type: "ImageView", id: "v1", path: `file://${viewed}` }, 2),
      line({ type: "Extension", kind: "image_gen.generation", id: "g2", status: "failed", revisedPrompt: "A mill", failure: { message: "Blocked" } }, 3),
    ];
    const raw = new CodexTranscript().push(lines).ops;
    expect(raw[0]).toEqual({ op: "block", block: { kind: "tool", id: "g1", name: "ImageGen", input: { prompt: "A lumber camp" } } });
    expect(raw[1]).toEqual({ op: "result", id: "g1", text: `Saved at ${saved}`, isError: false });
    expect(raw[5]).toEqual({ op: "result", id: "g2", text: "Blocked", isError: true });
    expect(pictures(new PictureOps(new Shown(), () => undefined).add(raw))).toEqual([
      ["g1:pictures", "", 1],
      ["v1:pictures", "", 1],
    ]);
  });

  test("Antigravity: generate_image, and the file its result names", () => {
    const saved = file("agy/hut_1.jpg", JPG);
    const step = (o: object) => JSON.stringify(o);
    const raw = new AntigravityTranscript().push([
      step({ step_index: 0, type: "USER_INPUT", content: "<USER_REQUEST>\nDraw a hut\n</USER_REQUEST>" }),
      step({ step_index: 1, type: "PLANNER_RESPONSE", content: "", tool_calls: [{ name: "generate_image", args: { Prompt: "A hut", ImageName: "hut", AspectRatio: "4:3" } }] }),
      step({ step_index: 2, type: "GENERIC", content: `Created At: 2026-12-01T10:00:00+01:00\nCompleted At: 2026-12-01T10:00:22+01:00\nDuration: 22s\nGenerated image is saved at ${saved}.` }),
    ]).ops;
    expect(raw[1]).toEqual({ op: "block", block: { kind: "tool", id: "s1:0", name: "ImageGen", input: { prompt: "A hut" } } });
    expect(pictures(new PictureOps(new Shown(), () => undefined).add(raw))).toEqual([["s1:0:pictures", "", 1]]);
  });
});
