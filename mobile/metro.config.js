const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");
const { withUniwindConfig } = require("uniwind/metro");

const config = getDefaultConfig(__dirname);

// The app imports the bridge contract (../src/protocol.ts) as types only, which Babel erases, so
// Metro never needs to see the bridge's code. Keep it out of the watcher and the resolver anyway.
config.resolver.blockList = [
  ...[config.resolver.blockList ?? []].flat(),
  new RegExp(`^${path.resolve(__dirname, "android").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/.*`),
];

// Uniwind must be the outermost wrapper.
module.exports = withUniwindConfig(config, {
  cssEntryFile: "./global.css",
  dtsFile: "./uniwind-types.d.ts",
});
