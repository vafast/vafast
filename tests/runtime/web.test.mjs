import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as web from "vafast/web";
import worker from "./web-worker.mjs";

const get = (path, options) =>
  worker.fetch(new Request("https://local.test" + path, options));
test("web entry is independent of both HTTP adapters, Node types and JIT", () => {
  const url = new URL(import.meta.resolve("vafast/web"));
  for (const file of ["index.mjs", "index.d.mts"]) {
    assert.doesNotMatch(
      readFileSync(new URL(file, url), "utf8"),
      /["'](?:node:|bun:|@sinclair\/typebox\/compiler)|globalThis\.Function|new Function\(|\bprocess\./,
    );
  }
  assert.equal("serve" in web, false);
});

test("web handler preserves routing, middleware, cookies, nested query and SSE", async () => {
  const r = await get("/items/%2F?filter[x]=1", {
    headers: { Cookie: "theme=dark" },
  });
  assert.deepEqual(await r.json(), {
    id: "%2F",
    query: { filter: { x: "1" } },
    theme: "dark",
  });
  assert.equal((await get("/unknown")).status, 404);
  assert.equal((await get("/items/new")).status, 405);
  const preflight = await get("/items/new", { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("allow"), "POST");
  assert.equal(
    (await get("/items/1", { headers: { "x-stop": "1" } })).status,
    403,
  );
  const stream = await get("/events");
  assert.equal(stream.headers.get("content-type"), "text/event-stream");
  assert.equal(await stream.text(), "data: hello\n\n");
});

test("web validation runs without runtime string compilation", async () => {
  const post = (body) =>
    get("/items/new", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
  assert.equal((await post("{")).status, 400);
  const fail = await post('{"email":"bad"}');
  assert.equal(fail.status, 422);
  assert.equal((await fail.json()).details[0].field, "email");
  assert.equal(
    (await (await post('{"email":"a@example.com"}')).json()).email,
    "a@example.com",
  );
});

test("web metadata stays scoped to each request across awaits", async () => {
  const other = new web.Server(
    web.defineRoutes([
      {
        method: "GET",
        path: "/other",
        handler: async (ctx) => {
          await Promise.resolve();
          return web.getApiSpec(ctx);
        },
      },
    ]),
  );
  const [one, two, ctx] = await Promise.all([
    get("/spec"),
    other.fetch(new Request("https://local.test/other")),
    get("/context"),
  ]);
  assert.equal((await one.json()).routes.length, 5);
  assert.deepEqual(
    (await two.json()).routes.map((r) => r.path),
    ["/other"],
  );
  assert.deepEqual(await ctx.json(), { items: true });
  assert.throws(() => web.getRouteRegistry());
});

test("sharing a Request across apps cannot expose the other registry", async () => {
  const makeApp = () =>
    new web.Server(
      web.defineRoutes([
        {
          method: "GET",
          path: "/shared",
          handler: async ({ req }) => {
            await Promise.resolve();
            assert.throws(() => web.getRouteRegistry(req));
            return "isolated";
          },
        },
      ]),
    );
  const request = new Request("https://local.test/shared");
  const replies = await Promise.all([
    makeApp().fetch(request),
    makeApp().fetch(request),
  ]);
  for (const reply of replies) assert.equal(await reply.text(), "isolated");
});

test("web dispatch never inherits locals from an earlier application", async () => {
  const req = new Request("https://local.test/shared");
  const first = new web.Server(
    web.defineRoutes([
      {
        method: "GET",
        path: "/shared",
        middleware: [
          web.defineMiddleware(async (_, next) => next({ user: "first" })),
        ],
        handler: ({ locals }) => locals,
      },
    ]),
  );
  const second = new web.Server(
    web.defineRoutes([
      { method: "GET", path: "/shared", handler: ({ locals }) => locals },
    ]),
  );
  assert.deepEqual(await (await first.fetch(req)).json(), { user: "first" });
  assert.deepEqual(await (await second.fetch(req)).json(), {});
});

test("explicit Web metadata resolves the concrete method and route", async () => {
  const app = new web.Server(
    web.defineRoutes([
      {
        method: "GET",
        path: "/private/:id",
        permission: "private",
        handler: ({ req }) =>
          web
            .getRouteRegistry(req)
            .resolve(req.method, new URL(req.url).pathname)?.permission,
      },
    ]),
  );
  const request = new Request("https://localhost/private/42/");
  assert.equal(await (await app.fetch(request)).text(), "private");
  assert.equal(
    web.getRouteRegistry(request).resolve("POST", "/private/42"),
    undefined,
  );
  assert.equal(web.getApiSpec(request).routes[0].path, "/private/:id");
});
