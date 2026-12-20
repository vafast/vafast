// 每个构建单独启动进程，避免异步上下文跟踪影响其他版本。
import { pathToFileURL } from "node:url";
const [entry, variantMode = "all", ns = "20000", rounds = "11"] =
  process.argv.slice(2);
const variant = entry ?? "local";
const target =
  entry && entry !== "local" ? pathToFileURL(entry).href : "vafast";
const { Server, defineRoutes } = await import(target);
class Quiet extends Server {
  logRoutes() {}
}
const routes = defineRoutes([
  {
    method: "GET",
    path: "/api/items0/:id",
    handler: ({ params }) => ({ id: params.id }),
  },
]);
const mw = async (_, next) => next();
const post = async (_, next) => {
  const res = await next();
  res.headers.append("x-trace", "1");
  return res;
};
const url = "http://localhost/api/items0/42";
const req = new Request(url);
const n = +ns;
const cases = {
  simple: [0, mw, false],
  four: [4, mw, false],
  fresh: [4, mw, true],
  onion: [4, post, true],
};
if (!(variantMode === "all" || Object.hasOwn(cases, variantMode)))
  throw new Error("Unknown benchmark scenario");
if (![n, +rounds].every((value) => Number.isSafeInteger(value) && value > 0))
  throw new Error("Expected positive iteration and round counts");
for (const [name, [count, middleware, fresh]] of Object.entries(cases)) {
  if (variantMode !== "all" && variantMode !== name) continue;
  const app = new Quiet(routes);
  for (let i = 0; i < count; i++) app.use(middleware);
  const probe = await app.fetch(new Request(url));
  if (
    (await probe.json()).id !== "42" ||
    (name === "onion" && probe.headers.get("x-trace") !== "1, 1, 1, 1")
  )
    throw Error("response mismatch");
  const times = [];
  for (let j = 0; j < +rounds + 5; j++) {
    const t = performance.now();
    for (let i = 0; i < n; i++) {
      const r = await app.fetch(fresh ? new Request(url) : req);
      if (r.status !== 200) throw Error("unexpected status");
    }
    if (j >= 5) times.push(+(performance.now() - t).toFixed(3));
  }
  const sorted = times.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  console.log(
    JSON.stringify({
      version: process.versions.bun || process.version,
      variant,
      name,
      n,
      median,
      times,
    }),
  );
}
