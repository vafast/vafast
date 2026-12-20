import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import test from "node:test";

const bun = Boolean(process.versions.bun);
const entry = import.meta.resolve("vafast");
const dist = new URL(".", entry);
const require = createRequire(import.meta.url);

test("root and /mod select the runtime entry and share one API", async () => {
  const expected = new URL(bun ? "index.bun.mjs" : "index.node.mjs", dist);
  for (const name of ["vafast", "vafast/mod"]) {
    assert.equal(import.meta.resolve(name), expected.href);
    assert.equal(require.resolve(name), fileURLToPath(expected));
  }
  const root = await import("vafast");
  const mod = await import("vafast/mod");
  const node = await import("vafast/node-server");
  assert.equal(root.serve === node.serve, !bun);
  assert.equal(root.serve, mod.serve);
  assert.equal(root.Server, mod.Server);
  assert.equal(
    typeof (await import("vafast/monitoring")).withMonitoring,
    "function",
  );
});

test("default and runtime entry points expose the same framework objects", async () => {
  const api = await import("vafast");
  const fallback = await import(new URL("index.mjs", dist).href);
  assert.equal(fallback.serve, api.serve);
  for (const file of ["index.mjs", "index.node.mjs", "index.bun.mjs"]) {
    const other = await import(new URL(file, dist).href);
    assert.deepEqual(Object.keys(other).sort(), Object.keys(api).sort());
    for (const key of Object.keys(api)) {
      if (key !== "serve") assert.equal(other[key], api[key], key);
    }
  }
});

test("Node entry dependency graph excludes the Bun adapter", () => {
  // Follow the emitted ESM imports, including tsdown's side-effect imports.
  // Source maps identify the original modules even when chunk hashes change.
  const visited = new Set();
  const sources = new Set();
  function visit(url) {
    if (visited.has(url.href)) return;
    visited.add(url.href);
    const code = readFileSync(url, "utf8");
    // Pure re-export files do not have a source map.
    const mapName = code.match(/^\/\/# sourceMappingURL=(.+)$/m)?.[1];
    if (mapName) {
      const map = JSON.parse(readFileSync(new URL(mapName, url), "utf8"));
      for (const source of map.sources) sources.add(source);
    }
    for (const [, path] of code.matchAll(
      /^(?:import|export)\s+(?:[^"'\n]*?from\s+)?["'](\.\.?\/[^"']+)["']/gm,
    )) {
      visit(new URL(path, url));
    }
  }
  visit(new URL("index.node.mjs", dist));
  const includes = (path) => Array.from(sources).some((s) => s.endsWith(path));
  assert.ok(includes("src/node-server/serve.ts"));
  assert.ok(!includes("src/serve.ts"));
  assert.ok(!Array.from(sources).some((s) => s.includes("src/bun-server/")));
  visit(new URL("index.bun.mjs", dist));
  assert.ok(includes("src/bun-server/serve.ts"));
  assert.ok(includes("src/bun-server/request.ts"));
  assert.ok(!includes("src/serve.ts"));
});
