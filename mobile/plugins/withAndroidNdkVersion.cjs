const { withProjectBuildGradle } = require("expo/config-plugins");

// React Native asks for NDK 27.1; this machine has 27.2 (same r27 line, ABI-compatible). Pinning it
// here saves a ~2 GB NDK download. Expo's root-project plugin only sets `ndkVersion` when the
// root project has not set it yet, so it must be set before that plugin is applied.
const NDK_VERSION = process.env.HCV_ANDROID_NDK_VERSION || "27.2.12479018";
const MARKER = "// ndkVersion pinned by withAndroidNdkVersion";

module.exports = function withAndroidNdkVersion(config) {
  return withProjectBuildGradle(config, (next) => {
    let contents = next.modResults.contents;
    if (contents.includes(MARKER)) return next;
    const anchor = 'apply plugin: "expo-root-project"';
    if (!contents.includes(anchor)) {
      throw new Error("withAndroidNdkVersion: the root build.gradle no longer applies expo-root-project; update the anchor.");
    }
    contents = contents.replace(anchor, `${MARKER}\next.ndkVersion = "${NDK_VERSION}"\n\n${anchor}`);
    next.modResults.contents = contents;
    return next;
  });
};
