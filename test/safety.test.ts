import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { peek } from "../src/agents.ts";
import { safely } from "../src/safe.ts";
import { Tail } from "../src/tail.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "hcv-"));
const line = (o: object) => `${JSON.stringify(o)}\n`;
const reply = (text: string) => line({ type: "assistant", uuid: text, message: { content: [{ type: "text", text }] } });

describe("files that vanish or can't be read don't throw", () => {
  test("peek", () => {
    const path = join(tmp(), "s.jsonl");
    writeFileSync(path, reply("Hello."));
    expect(peek(path)?.preview).toBe("Hello.");
    writeFileSync(path, reply("Hello.") + reply("More."));
    chmodSync(path, 0o000);
    expect(peek(path)).toBeNull();
    chmodSync(path, 0o600);
    rmSync(path);
    expect(peek(path)).toBeNull();
  });

  test("Tail", () => {
    const path = join(tmp(), "s.jsonl");
    writeFileSync(path, '{"a":1}\n');
    const tail = new Tail(path);
    expect(tail.read()).toEqual(['{"a":1}']);
    writeFileSync(path, '{"a":1}\n{"b":2}\n');
    chmodSync(path, 0o000);
    expect(tail.read()).toBeNull();
    chmodSync(path, 0o600);
    rmSync(path);
    expect(tail.read()).toBeNull();
  });

  test("Tail reads in bounded pieces and says how much is left", () => {
    const path = join(tmp(), "s.jsonl");
    writeFileSync(path, '{"a":1}\n{"b":2}\n{"c":3}\n');
    const tail = new Tail(path);
    expect(tail.read(12)).toEqual(['{"a":1}']);
    expect(tail.behind).toBe(12);
    expect(tail.read(100)).toEqual(['{"b":2}', '{"c":3}']);
    expect(tail.behind).toBe(0);
  });

  test("peek reads at most a window when far behind, and keeps the title it had", () => {
    const path = join(tmp(), "s.jsonl");
    writeFileSync(path, line({ type: "ai-title", aiTitle: "Checkout bug" }) + reply("First."));
    expect(peek(path)).toMatchObject({ title: "Checkout bug", preview: "First." });
    // 3 MB of tool output, then a reply: only the last megabyte is read.
    writeFileSync(path, line({ type: "ai-title", aiTitle: "Checkout bug" }) + reply("First.") + line({ type: "user", text: "x".repeat(3 * 1024 * 1024) }) + reply("Last."));
    expect(peek(path)).toMatchObject({ title: "Checkout bug", preview: "Last." });
  });
});

describe("errors in callbacks are logged, not thrown", () => {
  test("safely", async () => {
    const seen: unknown[] = [];
    const orig = console.error;
    console.error = (...a: unknown[]) => seen.push(a[0]);
    try {
      safely("sync", () => {
        throw new Error("boom");
      })();
      safely("async", async () => {
        throw new Error("later");
      })();
      await Bun.sleep(5);
    } finally {
      console.error = orig;
    }
    expect(seen).toEqual(["sync:", "async:"]);
  });

  test("keepServing: an uncaught error in a timer doesn't end the process", async () => {
    const script = join(tmp(), "crash.ts");
    writeFileSync(
      script,
      `import { keepServing } from ${JSON.stringify(join(import.meta.dir, "../src/safe.ts"))};
keepServing();
setTimeout(() => { throw new Error("timer"); }, 5);
Promise.reject(new Error("promise"));
setTimeout(() => console.log("still serving"), 50);`,
    );
    const p = Bun.spawn([process.execPath, script], { stdout: "pipe", stderr: "pipe" });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    expect(out.trim()).toBe("still serving");
    expect(code).toBe(0);
  });
});
