import { describe, expect, it } from "vitest";

import { addressKind, cleanName, hostPort, pairingWarnings, parsePairingLink } from "./pairing";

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

describe("pairing trust", () => {
  const link = (url: string, name = "") => `herdrchat://pair?url=${encodeURIComponent(url)}&token=${TOKEN}&name=${encodeURIComponent(name)}`;

  it("rejects addresses with credentials, a query or a fragment", () => {
    for (const u of ["http://me:pw@100.76.1.2:7841", "http://me@100.76.1.2:7841", "http://a:1/?x=1", "http://a:1#f"]) {
      const r = parsePairingLink(link(u));
      expect(r.ok, u).toBe(false);
    }
  });

  it("strips control and bidi characters from the name, and caps its length", () => {
    const r = parsePairingLink(link("http://100.76.1.2:7841", "stu‮dio\u0000 \n  box"));
    expect(r.ok && r.link.name).toBe("studio box");
    const long = parsePairingLink(link("http://100.76.1.2:7841", "x".repeat(200)));
    expect(long.ok && long.link.name.length).toBe(64);
    expect(cleanName("‏⁦")).toBe("");
  });

  it("names the machine after the host when the name is empty after cleaning", () => {
    const r = parsePairingLink(link("http://100.76.1.2:7841", "‮"));
    expect(r.ok && r.link.name).toBe("100.76.1.2");
  });

  it("tells loopback, Tailscale and LAN addresses from the internet", () => {
    const cases: [string, string][] = [
      ["http://127.0.0.1:7841", "loopback"],
      ["http://localhost:7841", "loopback"],
      ["http://[::1]:7841", "loopback"],
      ["http://100.64.0.1:7841", "tailscale"],
      ["http://100.127.255.1:7841", "tailscale"],
      ["http://studio.tail1234.ts.net:7841", "tailscale"],
      ["http://[fd7a:115c:a1e0::1]:7841", "tailscale"],
      ["http://10.0.2.2:7843", "lan"],
      ["http://172.20.1.1:7841", "lan"],
      ["http://192.168.1.20:7841", "lan"],
      ["http://studio.local:7841", "lan"],
      ["http://studio:7841", "lan"],
      ["http://[fd12:3456::1]:7841", "lan"],
      ["http://100.128.0.1:7841", "internet"],
      ["http://172.32.0.1:7841", "internet"],
      ["https://bridge.example.com", "internet"],
      ["http://8.8.8.8:7841", "internet"],
    ];
    for (const [u, kind] of cases) expect(addressKind(u), u).toBe(kind);
  });

  it("warns about internet addresses and a familiar name at a new address", () => {
    const l = { url: "http://203.0.113.9:7841", token: TOKEN, name: "Studio" };
    const w = pairingWarnings(l, [{ name: "studio", url: "http://100.76.1.2:7841" }]);
    expect(w).toHaveLength(2);
    expect(w[0]!.message).toMatch(/local network or Tailscale/);
    expect(w[1]!.message).toMatch(/100\.76\.1\.2:7841/);
    // The same computer again (a re-pair) is not a warning.
    expect(pairingWarnings({ ...l, url: "http://100.76.1.2:7841" }, [{ name: "studio", url: "http://100.76.1.2:7841" }])).toEqual([]);
  });

  it("shows the address as host:port", () => {
    expect(hostPort("http://100.76.1.2:7841")).toBe("100.76.1.2:7841");
    expect(hostPort("https://[fd7a:115c:a1e0::1]:7841")).toBe("[fd7a:115c:a1e0::1]:7841");
  });
});
