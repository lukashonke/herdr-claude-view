const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

// Expo's template labels the application "@string/app_name". Android's package installer shows
// "dev.honke.herdrchat.MainApplication" in its "App installed" dialog after an update: when it
// can no longer load that resource from the package file it installed from, it falls back to the
// application's class name. A label written into the manifest as plain text needs no resource,
// so the dialog shows the app's name. The app has one name in every language.

/** Sets the application's label to the plain text `name`. Exported for the unit test. */
function setAppLabel(manifest, name) {
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  application.$["android:label"] = name;
  return manifest;
}

module.exports = function withAndroidAppLabel(config) {
  return withAndroidManifest(config, (next) => {
    setAppLabel(next.modResults, config.name);
    return next;
  });
};
module.exports.setAppLabel = setAppLabel;
