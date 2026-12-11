import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { setAppLabel } = require("./withAndroidAppLabel.cjs") as { setAppLabel: (manifest: unknown, name: string) => any };

// Expo's manifest as the plugin gets it: the application and its main activity both labelled by resource.
const manifest = () => ({
  manifest: {
    application: [
      {
        $: { "android:name": ".MainApplication", "android:label": "@string/app_name" },
        activity: [{ $: { "android:name": ".MainActivity", "android:label": "@string/app_name" } }],
      },
    ],
  },
});

describe("withAndroidAppLabel", () => {
  it("labels the application with plain text, so the installer needs no resource for it", () => {
    const out = setAppLabel(manifest(), "Herdr Chat");
    expect(out.manifest.application[0].$["android:label"]).toBe("Herdr Chat");
    // The rest of the application and its activity stay as they were.
    expect(out.manifest.application[0].$["android:name"]).toBe(".MainApplication");
    expect(out.manifest.application[0].activity[0].$["android:label"]).toBe("@string/app_name");
  });

  it("refuses a manifest without an application", () => {
    expect(() => setAppLabel({ manifest: {} }, "Herdr Chat")).toThrow();
  });
});
