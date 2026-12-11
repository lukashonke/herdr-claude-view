import { describe, expect, it } from "vitest";

import { childPath, folderName, matchFolders, nameLine, parentPath, placeLabel, readPlace, tilde } from "./newSpace";

describe("paths as shown", () => {
  it("shortens the home folder to ~", () => {
    expect(tilde("/Users/demo", "/Users/demo")).toBe("~");
    expect(tilde("/Users/demo/code/shop", "/Users/demo")).toBe("~/code/shop");
    // A folder that only starts like home is not under it.
    expect(tilde("/Users/demolition/x", "/Users/demo")).toBe("/Users/demolition/x");
    expect(tilde("/srv/app", "/Users/demo")).toBe("/srv/app");
    expect(tilde("/srv/app", "")).toBe("/srv/app");
  });

  it("names a folder, a place, a child and a parent", () => {
    expect(folderName("/code/shop")).toBe("shop");
    expect(folderName("/")).toBe("/");
    expect(placeLabel("/Users/demo", "/Users/demo")).toBe("Home");
    expect(placeLabel("/Users/demo/code", "/Users/demo")).toBe("code");
    expect(childPath("/code", "shop")).toBe("/code/shop");
    expect(childPath("/", "code")).toBe("/code");
    expect(parentPath("/code/shop")).toBe("/code");
    expect(parentPath("/code")).toBe("/");
    expect(parentPath("/")).toBeNull();
  });
});

describe("matchFolders", () => {
  const names = ["api", "billing", "shop", "shop-admin", "web-shop", "Shopify-sync"];
  it("puts names starting with the text first, then names holding it, case ignored", () => {
    expect(matchFolders(names, "shop")).toEqual(["shop", "shop-admin", "Shopify-sync", "web-shop"]);
    expect(matchFolders(names, " SHOP ")).toEqual(["shop", "shop-admin", "Shopify-sync", "web-shop"]);
    expect(matchFolders(names, "zzz")).toEqual([]);
  });
  it("blank shows everything, as a copy", () => {
    const all = matchFolders(names, "  ");
    expect(all).toEqual(names);
    expect(all).not.toBe(names);
  });
});

describe("what is sent and remembered", () => {
  it("sends the name as one trimmed line, nothing for blank", () => {
    expect(nameLine("  Shop 2 \n")).toBe("Shop 2");
    expect(nameLine("a\nb")).toBe("a b");
    expect(nameLine("   ")).toBeUndefined();
    expect(nameLine("x".repeat(80))).toHaveLength(60);
  });
  it("remembers only an absolute path", () => {
    expect(readPlace("/Users/demo/code")).toBe("/Users/demo/code");
    for (const bad of [undefined, null, 7, "", "code", "~/code", `/${"x".repeat(1024)}`]) expect(readPlace(bad)).toBeNull();
  });
});
