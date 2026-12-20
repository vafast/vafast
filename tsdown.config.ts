import { fileURLToPath } from "node:url";
import { defineConfig } from "tsdown";

const web = (name: string) =>
  fileURLToPath(new URL(`./src/web/${name}.ts`, import.meta.url));

export default defineConfig([
  {
    entry: ["src/**/*.ts", "!src/web/**"],
    format: ["esm"],
    dts: true,
    clean: true,
    sourcemap: true,
    outDir: "dist",
  },
  {
    entry: { index: "src/web/index.ts" },
    platform: "neutral",
    format: ["esm"],
    target: "es2022",
    fixedExtension: true,
    define: { process: "undefined" },
    dts: true,
    sourcemap: true,
    outDir: "dist/web",
    alias: {
      "./request-scope": web("request-scope"),
      "./schema-check": web("schema-check"),
    },
  },
]);
