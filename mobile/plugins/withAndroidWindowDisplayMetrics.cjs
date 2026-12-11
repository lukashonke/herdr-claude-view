// Borrowed from an MIT-licensed project; see NOTICE.md.
const { withMainActivity } = require("expo/config-plugins");

// React Native converts touches and measures text at the display's density, which can differ
// from the activity's: external displays, and One UI split screen (321 vs 420 dpi on a Galaxy
// Z Fold). Expo's root constructor and ReactHost configuration changes reset it, so rebind
// after both with the activity's density, which layout uses.
const DISPLAY_METRICS_METHODS = `
  // Expo constructs the root view after onCreate; its constructor resets metrics.
  override fun setContentView(view: View?) {
    super.setContentView(view)
    bindWindowDisplayMetrics()
    laidOutDensityDpi = resources.displayMetrics.densityDpi
    // After a rotation, ReactRootView's global layout listener resets metrics to the
    // display's. Pre-draw runs after every global layout listener in that traversal.
    window.decorView.viewTreeObserver.addOnPreDrawListener {
      if (DisplayMetricsHolder.getScreenDisplayMetrics().densityDpi != resources.displayMetrics.densityDpi) {
        bindWindowDisplayMetrics()
      }
      true
    }
  }

  private fun bindWindowDisplayMetrics() {
    DisplayMetricsHolder.initDisplayMetrics(this)
    val activityMetrics = resources.displayMetrics
    // Fabric measures text off the main thread; publish the corrected metrics whole.
    DisplayMetricsHolder.setScreenDisplayMetrics(
      DisplayMetrics().apply {
        setTo(DisplayMetricsHolder.getScreenDisplayMetrics())
        density = activityMetrics.density
        densityDpi = activityMetrics.densityDpi
      },
    )
  }

  private var laidOutDensityDpi = 0

  // Fabric learns the density only when the React root measures, and Android skips measuring
  // a view whose pixel size is unchanged. A density change right after a size change (an
  // unfold) would otherwise leave the app laid out at the old dp size until relaunch.
  // requestLayout() marks the root PFLAG_FORCE_LAYOUT, which makes measure() call onMeasure
  // even with the same pixel spec.
  private fun relayoutReactRootOnDensityChange() {
    val densityDpi = resources.displayMetrics.densityDpi
    if (densityDpi == laidOutDensityDpi) {
      return
    }
    laidOutDensityDpi = densityDpi
    findReactRoot(window.decorView)?.requestLayout()
  }

  private fun findReactRoot(view: View): ReactRootView? {
    if (view is ReactRootView) {
      return view
    }
    if (view is ViewGroup) {
      for (index in 0 until view.childCount) {
        findReactRoot(view.getChildAt(index))?.let { return it }
      }
    }
    return null
  }
`;

function insertAfter(contents, anchor, insertion, description) {
  const index = contents.indexOf(anchor);
  if (index === -1) {
    throw new Error(
      `withAndroidWindowDisplayMetrics: could not find ${description} in MainActivity — the Expo template changed; update the plugin anchors.`,
    );
  }
  const end = index + anchor.length;
  return contents.slice(0, end) + insertion + contents.slice(end);
}

function addImport(contents, importLine) {
  if (contents.includes(importLine)) {
    return contents;
  }
  return insertAfter(
    contents,
    "import android.os.Bundle",
    `\n${importLine}`,
    "the android.os.Bundle import",
  );
}

const CONFIGURATION_CHANGED_CALLS = `
    bindWindowDisplayMetrics()
    relayoutReactRootOnDensityChange()`;

/** Adds the display-metrics code to the Kotlin source of the Expo template's MainActivity. */
function transformMainActivity(contents) {
  if (contents.includes("bindWindowDisplayMetrics()")) {
    return contents;
  }
  if (contents.includes("DisplayMetricsHolder.initDisplayMetrics(this)")) {
    throw new Error(
      "withAndroidWindowDisplayMetrics: MainActivity has an older version of this plugin's code; run expo prebuild with --clean.",
    );
  }

  contents = addImport(contents, "import android.util.DisplayMetrics");
  contents = addImport(contents, "import android.view.View");
  contents = addImport(contents, "import android.view.ViewGroup");
  contents = addImport(contents, "import com.facebook.react.ReactRootView");
  contents = addImport(contents, "import com.facebook.react.uimanager.DisplayMetricsHolder");
  contents = insertAfter(
    contents,
    "class MainActivity : ReactActivity() {",
    DISPLAY_METRICS_METHODS,
    "the MainActivity class declaration",
  );
  // Extend the tablet-orientation override, after ReactHost resets metrics.
  const overrideStart = contents.indexOf(
    "override fun onConfigurationChanged(newConfig: Configuration) {",
  );
  if (overrideStart !== -1) {
    return (
      contents.slice(0, overrideStart) +
      insertAfter(
        contents.slice(overrideStart),
        "super.onConfigurationChanged(newConfig)",
        CONFIGURATION_CHANGED_CALLS,
        "the super call in the onConfigurationChanged override",
      )
    );
  }
  contents = addImport(contents, "import android.content.res.Configuration");
  return insertAfter(
    contents,
    "class MainActivity : ReactActivity() {",
    `
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)${CONFIGURATION_CHANGED_CALLS}
  }
`,
    "the MainActivity class declaration",
  );
}

function withAndroidWindowDisplayMetrics(config) {
  return withMainActivity(config, (nextConfig) => {
    if (nextConfig.modResults.language !== "kt") {
      throw new Error("withAndroidWindowDisplayMetrics: MainActivity must be Kotlin.");
    }
    nextConfig.modResults.contents = transformMainActivity(nextConfig.modResults.contents);
    return nextConfig;
  });
}

module.exports = withAndroidWindowDisplayMetrics;
module.exports.transformMainActivity = transformMainActivity;
