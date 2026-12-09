const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

// Folding a Galaxy Z Fold moves the app between two screens with different sizes and densities
// (folded about 1080x2520 at 420 dpi, unfolded about 1968x2184 at 400). Expo's template lets the
// activity handle size, layout and orientation changes itself, but not `density`, so Android
// recreated the activity on every fold and the open chat and its scroll position were lost.
// React Native handles the change in place (ReactActivity forwards onConfigurationChanged and the
// JS side gets new window dimensions); withAndroidWindowDisplayMetrics rebinds the density.
const FOLD_CHANGES = ["orientation", "screenSize", "smallestScreenSize", "screenLayout", "density", "colorMode"];

module.exports = function withAndroidFoldConfigChanges(config) {
  return withAndroidManifest(config, (next) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(next.modResults);
    const current = (activity.$["android:configChanges"] ?? "").split("|").filter(Boolean);
    for (const change of FOLD_CHANGES) if (!current.includes(change)) current.push(change);
    activity.$["android:configChanges"] = current.join("|");
    return next;
  });
};
