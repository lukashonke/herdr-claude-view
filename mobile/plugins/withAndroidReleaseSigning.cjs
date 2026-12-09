const { withAppBuildGradle } = require("expo/config-plugins");

// Release builds are signed with a private key kept outside the repo, never with the debug key
// Expo's template uses (that key is public, so anyone could ship an "update" over our install).
// The key and its passwords are read from a properties file:
//   $HERDR_CHAT_SIGNING, else ~/.config/herdr-chat/signing.properties
//   storeFile=/abs/path/release.keystore  storePassword=…  keyAlias=…  keyPassword=…
// Without it a release build stops at once with a message that says how to make one; debug
// builds don't need it. See mobile/README.md, "Release signing".
const MARK = "// withAndroidReleaseSigning";

const SIGNING = `
${MARK}
def herdrSigningFile = file(System.getenv("HERDR_CHAT_SIGNING") ?: "\${System.getProperty('user.home')}/.config/herdr-chat/signing.properties")
def herdrSigning = new Properties()
if (herdrSigningFile.exists()) herdrSigningFile.withInputStream { herdrSigning.load(it) }
def herdrSigningOk = ["storeFile", "storePassword", "keyAlias", "keyPassword"].every { herdrSigning.getProperty(it) } && file(herdrSigning.getProperty("storeFile") ?: "/nonexistent").exists()
gradle.taskGraph.whenReady { graph ->
    if (!herdrSigningOk && graph.allTasks.any { it.project == project && it.name ==~ /(package|bundle|sign)Release.*/ }) {
        throw new GradleException("Release signing is not set up: \${herdrSigningFile} is missing or incomplete, or its storeFile doesn't exist. " +
            "Release builds are never signed with the debug key. Create the key once as described in mobile/README.md (Release signing), " +
            "or point HERDR_CHAT_SIGNING at an existing signing.properties.")
    }
}
`;

module.exports = function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (next) => {
    let g = next.modResults.contents;
    if (g.includes(MARK)) return next;
    g = g.replace(/\nandroid \{/, `${SIGNING}\nandroid {`);
    g = g.replace(
      /signingConfigs \{\n(\s*)debug \{/,
      (_m, ind) =>
        `signingConfigs {\n${ind}release {\n${ind}    if (herdrSigningOk) {\n${ind}        storeFile file(herdrSigning.getProperty("storeFile"))\n${ind}        storePassword herdrSigning.getProperty("storePassword")\n${ind}        keyAlias herdrSigning.getProperty("keyAlias")\n${ind}        keyPassword herdrSigning.getProperty("keyPassword")\n${ind}    }\n${ind}}\n${ind}debug {`,
    );
    // The release build type's own signingConfig line: after "release {" in buildTypes, before
    // that block's closing brace.
    const DEBUG = "signingConfig signingConfigs.debug";
    const types = g.indexOf("buildTypes {");
    const start = types < 0 ? -1 : g.indexOf("release {", types);
    const end = start < 0 ? -1 : g.indexOf("\n        }", start);
    const line = start < 0 ? -1 : g.indexOf(DEBUG, start);
    if (line < 0 || end < 0 || line > end) throw new Error("withAndroidReleaseSigning: the release build type's signingConfig was not found");
    g = `${g.slice(0, line)}signingConfig signingConfigs.release${g.slice(line + DEBUG.length)}`;
    if (!g.includes("signingConfigs.release") || !g.includes(MARK)) throw new Error("withAndroidReleaseSigning: build.gradle did not take the change");
    next.modResults.contents = g;
    return next;
  });
};
