import { describe, expect, it } from "vitest";

import { parsePairingLink } from "./pairing";

const TOKEN = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MDEy";

describe("parsePairingLink", () => {
  it("reads url, token and name from the link", () => {
    const r = parsePairingLink(`herdrchat://pair?url=${encodeURIComponent("http://100.76.1.2:7841")}&token=${TOKEN}&name=studio`);
    expect(r).toEqual({ ok: true, link: { url: "http://100.76.1.2:7841", token: TOKEN, name: "studio" } });
  });

  it("accepts deep-link params, drops a trailing slash, and names the machine after the host", () => {
    const r = parsePairingLink({ url: "http://10.0.2.2:7843/", token: TOKEN });
    expect(r).toEqual({ ok: true, link: { url: "http://10.0.2.2:7843", token: TOKEN, name: "10.0.2.2" } });
  });

  it("explains what is wrong", () => {
    const fails = [
      "",
      "https://example.com",
      `herdrchat://pair?token=${TOKEN}`,
      "herdrchat://pair?url=http%3A%2F%2Fa%3A1",
      `herdrchat://pair?url=ftp%3A%2F%2Fa&token=${TOKEN}`,
      `herdrchat://pair?url=http%3A%2F%2Fa%3A1%2Fx&token=${TOKEN}`,
      "herdrchat://pair?url=http%3A%2F%2Fa%3A1&token=short",
    ];
    for (const f of fails) {
      const r = parsePairingLink(f);
      expect(r.ok, f).toBe(false);
      if (!r.ok) expect(r.reason.length).toBeGreaterThan(5);
    }
  });
});
