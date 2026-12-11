import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests cover the plain-TypeScript parts (client, stores, theme) and the config plugins'
// source transforms. They run in Node, so the modules they import must not import react-native.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/**/*.test.ts", "plugins/**/*.test.ts"], environment: "node" },
});
