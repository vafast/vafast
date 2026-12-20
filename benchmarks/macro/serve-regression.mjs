// Run with Node as the driver. The child runtime can be either node or bun.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { once } from "node:events";

const [, , runtime = "node", baseline] = process.argv;
if (!["node", "bun"].includes(runtime)) throw Error("Expected node or bun");
const worker = fileURLToPath(new URL("./serve-worker.mjs", import.meta.url));
// Resolve in the worker so Bun and Node select their own package conditions.
const current = "vafast";
const run = promisify(execFile);
const trials = 3;
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const results = [];
const rows = [
  "| Runtime | Scenario | Build | Median RPS | P99 ms | Peak RSS MiB |",
  "|---|---|---|---:|---:|---:|",
];

function start(file, scene) {
  const child = spawn(runtime, [worker, file, scene], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const ready = Promise.withResolvers();
  const samples = [];
  const timeout = setTimeout(
    () => ready.reject(new Error("server startup timed out")),
    10000,
  );
  child.once("error", ready.reject);
  child.once("exit", (code) =>
    ready.reject(new Error("server exited: " + code)),
  );
  createInterface({ input: child.stdout }).on("line", (line) => {
    const [tag, n] = line.split(" ");
    if (tag === "READY") ready.resolve("http://127.0.0.1:" + Number(n));
    if (tag === "RSS") samples.push(Number(n));
  });
  return {
    url: ready.promise.finally(() => clearTimeout(timeout)),
    samples,
    async close() {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid)
        return;
      const done = once(child, "exit");
      child.kill("SIGKILL");
      await done;
    },
  };
}
async function check(url, scene) {
  for (const id of scene === "fixed" ? [null] : ["42", "913"]) {
    const response = await fetch(url + (id ? "/api/items0/" + id : "/json"), {
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^application\/json/);
    assert.deepEqual(
      await response.json(),
      id ? { id } : { message: "Hello, World!" },
    );
  }
  if (scene === "dynamic") {
    for (const value of ["1", "2", "3", "4"]) {
      const res = await fetch(url + "/api/items0/42", {
        headers: { "X-Bench-Stop": value },
        signal: AbortSignal.timeout(3000),
      });
      assert.equal(res.status, 403);
      assert.equal(await res.text(), "blocked-" + value);
    }
  }
}
async function bench(service, scene, warm = false) {
  const target =
    (await service.url) + (scene === "fixed" ? "/json" : "/api/items0/42");
  service.samples.length = 0;
  const { stdout, stderr } = await run(
    "wrk",
    ["--latency", "-t2", "-c32", warm ? "-d2s" : "-d3s", target],
    { timeout: 15000 },
  );
  assert.doesNotMatch(stdout + stderr, /Socket errors|Non-2xx/);
  const rps = Number(stdout.match(/Requests\/sec:\s+([\d.]+)/)?.[1]);
  const peakMiB = Math.max(...service.samples) / 1048576;
  assert.ok(rps > 0 && peakMiB > 0, stdout);
  const tail = stdout.match(/99%\s+([\d.]+)(us|ms|s)/);
  assert.ok(tail, stdout);
  const p99Ms = Number(tail[1]) * { us: 0.001, ms: 1, s: 1000 }[tail[2]];
  return { rps, p99Ms, peakMiB, raw: stdout };
}
for (const scene of ["fixed", "dynamic"]) {
  const services = { current: start(current, scene) };
  if (baseline) services.base = start(resolve(baseline), scene);
  try {
    const names = Object.keys(services);
    const measurements = {};
    await Promise.all(names.map((name) => services[name].url));
    for (const name of names) {
      const service = services[name];
      measurements[name] = [];
      await check(await service.url, scene);
      await bench(service, scene, true);
    }
    for (let i = 0; i < trials; i++) {
      for (const name of i % 2 ? [...names].reverse() : names) {
        measurements[name].push(await bench(services[name], scene));
      }
    }
    const summaries = {};
    for (const name of names) {
      const runs = measurements[name];
      const rps = median(runs.map((r) => r.rps));
      const peak = Math.max(...runs.map((r) => r.peakMiB));
      const p99Ms = median(runs.map((r) => r.p99Ms));
      summaries[name] = { rps, p99Ms, peak };
      rows.push(
        `| ${runtime} | ${scene} | ${name} | ${Math.round(rps)} | ${p99Ms.toFixed(3)} | ${peak.toFixed(1)} |`,
      );
    }
    if (summaries.base) {
      const a = summaries.current,
        b = summaries.base;
      if (a.rps < b.rps * 0.85 || a.peak > b.peak * 1.25)
        console.warn(
          `::warning::${runtime} ${scene} needs recheck. Median RPS change ${((a.rps / b.rps - 1) * 100).toFixed(1)}%, peak RSS change ${((a.peak / b.peak - 1) * 100).toFixed(1)}%`,
        );
    }
    results.push({ runtime, scene, measurements, summaries });
  } finally {
    await Promise.all(
      Object.values(services).map((service) => service.close()),
    );
  }
}
const report = rows.join("\n") + "\n";
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
if (process.env.BENCH_OUTPUT)
  appendFileSync(process.env.BENCH_OUTPUT, JSON.stringify(results) + "\n");
