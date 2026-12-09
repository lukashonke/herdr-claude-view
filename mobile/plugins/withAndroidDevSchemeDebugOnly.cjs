const fs = require("fs");
const path = require("path");
const { withDangerousMod } = require("expo/config-plugins");

// expo-dev-client registers a second deep-link scheme (exp+<slug>) on the main activity so the
// Expo CLI can open a development build at a Metro URL. A release build has no use for it, and
// any app could use it to open ours. app.json turns the dev client's own registration off
// (addGeneratedScheme: false); this plugin puts the scheme back in the debug source set only,
// which Gradle merges into debug builds and leaves out of release builds.
const MARK = "<!-- withAndroidDevSchemeDebugOnly -->";

module.exports = function withAndroidDevSchemeDebugOnly(config) {
  const scheme = `exp+${config.slug}`;
  return withDangerousMod(config, [
    "android",
    async (next) => {
      const file = path.join(next.modRequest.platformProjectRoot, "app/src/debug/AndroidManifest.xml");
      let xml = fs.readFileSync(file, "utf8");
      if (xml.includes(MARK)) return next;
      const activity = `
    ${MARK}
    <activity android:name=".MainActivity">
      <intent-filter>
        <action android:name="android.intent.action.VIEW"/>
        <category android:name="android.intent.category.DEFAULT"/>
        <category android:name="android.intent.category.BROWSABLE"/>
        <data android:scheme="${scheme}"/>
      </intent-filter>
    </activity>
`;
      const selfClosing = /<application([^>]*?)\/>/;
      if (selfClosing.test(xml)) xml = xml.replace(selfClosing, `<application$1>${activity}  </application>`);
      else if (xml.includes("</application>")) xml = xml.replace("</application>", `${activity}  </application>`);
      else throw new Error(`withAndroidDevSchemeDebugOnly: no <application> in ${file}`);
      fs.writeFileSync(file, xml);
      return next;
    },
  ]);
};
