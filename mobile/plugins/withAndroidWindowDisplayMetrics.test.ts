import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { transformMainActivity } = require("./withAndroidWindowDisplayMetrics.cjs") as {
  transformMainActivity: (contents: string) => string;
};

// The parts of Expo's MainActivity template that the plugin anchors on.
const TEMPLATE = `package dev.example.app

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }
}
`;

// The template after withAndroidTabletOrientation, whose mod runs first during prebuild.
const WITH_TABLET_ORIENTATION = TEMPLATE.replace(
  "class MainActivity : ReactActivity() {",
  `class MainActivity : ReactActivity() {
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyTabletOrientation()
  }
`,
);

function body(contents: string, signature: string): string {
  const start = contents.indexOf(signature);
  expect(start).toBeGreaterThan(-1);
  return contents.slice(start, contents.indexOf("\n  }\n", start));
}

describe("transformMainActivity", () => {
  it("lays the React root out again when a configuration change brings a new density", () => {
    const out = transformMainActivity(TEMPLATE);

    expect(
      body(out, "override fun onConfigurationChanged(newConfig: Configuration) {"),
    ).toMatch(
      /super\.onConfigurationChanged\(newConfig\)\s+bindWindowDisplayMetrics\(\)\s+relayoutReactRootOnDensityChange\(\)$/,
    );
    const relayout = body(out, "private fun relayoutReactRootOnDensityChange() {");
    expect(relayout).toContain("if (densityDpi == laidOutDensityDpi) {");
    expect(relayout).toContain("findReactRoot(window.decorView)?.requestLayout()");
    // The density the root was first measured at is the baseline, so the first change counts.
    expect(body(out, "override fun setContentView(view: View?) {")).toContain(
      "laidOutDensityDpi = resources.displayMetrics.densityDpi",
    );
    for (const name of [
      "android.content.res.Configuration",
      "android.view.ViewGroup",
      "com.facebook.react.ReactRootView",
    ]) {
      expect(out).toContain(`\nimport ${name}\n`);
    }
  });

  it("extends an existing onConfigurationChanged override after its super call", () => {
    const out = transformMainActivity(WITH_TABLET_ORIENTATION);

    expect(out.match(/override fun onConfigurationChanged/g)).toHaveLength(1);
    expect(
      body(out, "override fun onConfigurationChanged(newConfig: Configuration) {"),
    ).toMatch(
      /super\.onConfigurationChanged\(newConfig\)\s+bindWindowDisplayMetrics\(\)\s+relayoutReactRootOnDensityChange\(\)\s+applyTabletOrientation\(\)$/,
    );
  });

  it("leaves an already transformed MainActivity unchanged", () => {
    const once = transformMainActivity(WITH_TABLET_ORIENTATION);

    expect(transformMainActivity(once)).toBe(once);
  });

  it("fails loudly when the template no longer has its anchors", () => {
    expect(() => transformMainActivity(TEMPLATE.replace("import android.os.Bundle\n", ""))).toThrow(
      /android\.os\.Bundle import/,
    );
  });
});
