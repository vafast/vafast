import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const smoke = process.argv.includes("--check");
for (const file of [
  "micro/router.bench.ts",
  "micro/parsers.bench.ts",
  "micro/handler.bench.ts",
  "micro/server.bench.ts",
  "macro/http.bench.ts",
  "micro/middleware.bench.mjs",
]) {
  const args = [fileURLToPath(new URL(file, import.meta.url))];
  if (smoke && file.endsWith(".mjs")) args.push("local", "all", "2", "1");
  execFileSync(process.execPath, args, {
    stdio: "inherit",
    env: { ...process.env, BENCH_SMOKE: smoke ? "1" : "0" },
  });
}
