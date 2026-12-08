// The bridge contract, re-exported for the app. `export type` only: Babel erases this file's
// imports, so Metro never bundles anything from the bridge's folder (../src/).
export type * from "../../../src/protocol.ts";
