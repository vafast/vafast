import { expect, expectTypeOf, it, vi } from "vitest";
import {
  defineMiddleware,
  defineRoute,
  defineRoutes,
  getApiSpec,
  getRouteRegistry,
  parseBody,
  Server,
  Type,
} from "../../src";
import { withMonitoring } from "../../src/monitoring";

const get = (path: string) => new Request("http://localhost" + path);
const post = (data: unknown) =>
  new Request("http://localhost/items/42?page=3", {
    method: "POST",
    headers: { "content-type": "application/json", cookie: "theme=light" },
    body: JSON.stringify(data),
  });

it("keeps concurrent request registries isolated across awaits and nested dispatch", async () => {
  const gate = Promise.withResolvers<void>();
  const app = new Server(
    defineRoutes([
      { method: "GET", path: "/one", handler: () => "one" },
      {
        method: "GET",
        path: "/api-spec",
        handler: async () => {
          await gate.promise;
          const nested = await other.fetch(get("/api-spec"));
          return {
            nested: await nested.json(),
            own: getApiSpec(),
            has: getRouteRegistry().has("GET", "/one"),
          };
        },
      },
    ]),
  );
  const other = new Server(
    defineRoutes([
      { method: "GET", path: "/two", handler: () => "two" },
      { method: "GET", path: "/api-spec", handler: getApiSpec },
    ]),
  );
  const pending = app.fetch(get("/api-spec"));
  const direct = other.fetch(get("/api-spec"));
  app.addRoutes(
    defineRoutes([{ method: "GET", path: "/extra", handler: () => "extra" }]),
  );
  gate.resolve();
  const one = await (await pending).json();
  const two = await (await direct).json();
  expect(one.has).toBe(true);
  expect(one.own.routes.map((r: { path: string }) => r.path)).toEqual([
    "/one",
    "/extra",
  ]);
  expect(one.nested.routes).toEqual([{ method: "GET", path: "/two" }]);
  expect(two.routes).toEqual(one.nested.routes);
  expect(app.getApiSpec().routes).toEqual(one.own.routes);
  expect(other.getApiSpec().routes).toEqual(two.routes);
  expect(getApiSpec([]).routes).toEqual([]);
  expect(getApiSpec().routes).toEqual(app.getApiSpec().routes);
});

it("uses validated inputs while exposing colliding middleware keys in locals", async () => {
  const extra = {
    req: "fake",
    headers: "fake",
    cookies: "fake",
    params: "fake",
    body: "fake",
    query: "fake",
    user: "Alice",
    locals: "custom",
  };
  const mw = defineMiddleware<typeof extra>(async (_, next) => next(extra));
  const app = new Server(
    defineRoutes([
      defineRoute({
        method: "POST",
        path: "/items/:id",
        middleware: [mw],
        schema: { body: Type.Object({ name: Type.String() }) },
        handler: ({
          req,
          body,
          query,
          params,
          headers,
          cookies,
          locals,
          user,
        }) => {
          expectTypeOf(body.name).toBeString();
          expectTypeOf(locals.body).toBeString();
          return {
            method: req.method,
            body,
            page: query.page,
            id: params.id,
            contentType: headers["content-type"],
            theme: cookies.theme,
            locals,
            user,
          };
        },
      }),
    ]),
  );
  const res = await app.fetch(post({ name: "real" }));
  expect(await res.json()).toEqual({
    method: "POST",
    body: { name: "real" },
    page: "3",
    id: "42",
    contentType: "application/json",
    theme: "light",
    locals: extra,
    user: "Alice",
  });
});

it("validates a body handed off after middleware consumed the request", async () => {
  const read = defineMiddleware<{ body: unknown }>(async (req, next) =>
    next({ body: await req.json() }),
  );
  const handler = vi.fn(({ body }) => body);
  const app = new Server(
    defineRoutes([
      {
        method: "POST",
        path: "/items/:id",
        middleware: [read],
        schema: { body: Type.Object({ name: Type.String() }) },
        handler,
      },
    ]),
  );
  expect((await app.fetch(post({ name: 7 }))).status).toBe(422);
  expect(await (await app.fetch(post({ name: "ok" }))).json()).toEqual({
    name: "ok",
  });
  expect(handler).toHaveBeenCalledTimes(1);
});

const query = Type.Object({
  page: Type.Integer({ minimum: 1 }),
  ratio: Type.Optional(Type.Number()),
  active: Type.Optional(Type.Boolean()),
  ids: Type.Optional(Type.Array(Type.Integer())),
  filter: Type.Optional(Type.Object({ flag: Type.Boolean() })),
  code: Type.Optional(Type.String()),
});
function queryServer(coerceQuery?: boolean) {
  return new Server(
    defineRoutes([
      defineRoute({
        method: "GET",
        path: "/",
        schema: { query, coerceQuery },
        handler: ({ query }) => {
          expectTypeOf(query.page).toBeNumber();
          return query;
        },
      }),
    ]),
  );
}

it("keeps strict query validation by default", async () => {
  expect((await queryServer().fetch(get("/?page=1"))).status).toBe(422);
});

it("only coerces declared fields, including arrays and nested fields", async () => {
  const app = queryServer(true);
  const result = await app.fetch(
    get(
      "/?page=2&ratio=-1.5&active=false&ids=5&ids=6&filter[flag]=true&code=001&extra=4",
    ),
  );
  expect(await result.json()).toEqual({
    page: 2,
    ratio: -1.5,
    active: false,
    ids: [5, 6],
    filter: { flag: true },
    code: "001",
    extra: "4",
  });
  expect(await (await app.fetch(get("/?page=1&ids=9"))).json()).toEqual({
    page: 1,
    ids: [9],
  });
});

it.each([
  "page=",
  "page=0",
  "page=1.5",
  "page=1.00000000000000001",
  "page=1x",
  "page=1&page=2",
  "page=9007199254740993",
  "page=1&ratio=1e999",
  "page=1&active=0",
  "page=1&ids=wrong",
  "page=1&ratio=1e-999",
])("rejects invalid query %s", async (input) => {
  const result = await queryServer(true).fetch(get("/?" + input));
  expect(result.status).toBe(422);
  expect(await result.json()).toMatchObject({
    details: [{ location: "query" }],
  });
});

it("aggregates templates without changing raw metrics, excludes and callbacks", async () => {
  const paths: string[] = [];
  const app = withMonitoring(
    new Server(
      defineRoutes([
        { method: "GET", path: "/items/:id", handler: () => "ok" },
      ]),
    ),
    {
      console: false,
      maxRecords: 3,
      excludePaths: ["/items/0"],
      onRequest: (m) => paths.push(m.path),
    },
  );
  for (let i = 0; i <= 10; i++) await app.fetch(get("/items/" + i));
  expect(Object.keys(app.getMonitoringStatus().byPath)).toEqual(["/items/:id"]);
  expect(app.getPathStats("/items/:id")?.count).toBe(10);
  expect(app.getPathStats("/items/5")?.count).toBe(10);
  expect(paths).toHaveLength(10);
  expect(paths[0]).toBe("/items/1");
  expect(app.getMonitoringMetrics().map((m) => m.path)).toEqual(
    paths.slice(-3),
  );
});

it("bounds raw and unmatched paths by recency and resets statistics", async () => {
  const app = withMonitoring(
    new Server(
      defineRoutes([
        { method: "GET", path: "/items/:id", handler: () => "ok" },
      ]),
    ),
    { console: false, maxPaths: 2, groupByRoute: false },
  );
  for (const path of ["/items/1", "/items/2", "/items/1", "/miss"])
    await app.fetch(get(path));
  expect(Object.keys(app.getMonitoringStatus().byPath)).toEqual([
    "/items/1",
    "/miss",
  ]);
  expect(app.getPathStats("/items/1")?.count).toBe(2);
  expect(app.getPathStats("/miss")?.errorCount).toBe(1);
  app.resetMonitoring();
  expect(app.getPathStats("/items/1")).toBeUndefined();
  expect(() => withMonitoring(new Server(), { maxPaths: 0 })).toThrow(
    RangeError,
  );
});

it("retains the originating registry on subsequent SSE pulls and cancellation", async () => {
  const paths: string[] = [];
  const record = () => paths.push(getApiSpec().routes[0].path);
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/one",
        sse: true,
        handler: async function* () {
          try {
            while (true) {
              record();
              yield "message";
            }
          } finally {
            record();
          }
        },
      },
    ]),
  );
  new Server(
    defineRoutes([{ method: "GET", path: "/two", handler: () => "two" }]),
  );
  const reader = (await app.fetch(get("/one"))).body!.getReader();
  for (let i = 0; i < 3; i++) expect((await reader.read()).done).toBe(false);
  await reader.cancel();
  expect(paths.length).toBeGreaterThanOrEqual(4);
  expect(new Set(paths)).toEqual(new Set(["/one"]));
});

it("keeps query enumerable, cached and writable alongside middleware locals", async () => {
  const app = new Server(
    defineRoutes([
      defineRoute({
        method: "GET",
        path: "/",
        middleware: [
          defineMiddleware<{ query: string }>(async (_, next) =>
            next({ query: "local" }),
          ),
        ],
        handler: (ctx) => {
          const copy = { ...ctx };
          const cached = copy.query === ctx.query;
          ctx.query = { replaced: "yes" };
          return {
            original: copy.query,
            cached,
            assigned: ctx.query,
            local: ctx.locals.query,
          };
        },
      }),
    ]),
  );
  const res = await app.fetch(get("/?filter[tag]=a&ids=1&ids=2"));
  expect(await res.json()).toEqual({
    original: { filter: { tag: "a" }, ids: ["1", "2"] },
    assigned: { replaced: "yes" },
    cached: true,
    local: "local",
  });
});

it("allows replacing unread query and preserves cookies with a body schema", async () => {
  const app = new Server(
    defineRoutes([
      {
        method: "POST",
        path: "/items/:id",
        schema: { body: Type.Object({ count: Type.Number() }) },
        handler: (ctx) => {
          ctx.req.headers.set("cookie", "theme=dark");
          ctx.query = { page: "5" };
          return { query: ctx.query, cookies: ctx.cookies };
        },
      },
    ]),
  );
  expect(await (await app.fetch(post({ count: 1 }))).json()).toEqual({
    query: { page: "5" },
    cookies: { theme: "light" },
  });
});

it("caches the original query across request replacement and context freezing", async () => {
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/",
        handler: (ctx) => {
          ctx.req = get("/?a=2");
          Object.freeze(ctx);
          const original = ctx.query;
          return { same: original === ctx.query, original };
        },
      },
    ]),
  );
  expect(await (await app.fetch(get("/?a=1"))).json()).toEqual({
    same: true,
    original: { a: "1" },
  });
});

it("uses the same registration snapshot for GET, preflight and metadata", async () => {
  const chain = [async (_: Request, next: () => Promise<Response>) => next()];
  const [route] = defineRoutes([
    { method: "GET", path: "/x", handler: () => "ok" },
  ]);
  route.middleware = chain;
  const app = new Server([route]);
  chain.push(async () => new Response("blocked", { status: 403 }));
  const statuses = async () =>
    Promise.all(
      ["GET", "OPTIONS"].map(
        async (method) =>
          (await app.fetch(new Request("http://localhost/x", { method })))
            .status,
      ),
    );
  expect(await statuses()).toEqual([200, 204]);
  expect(app.getRoutesWithMeta()[0].middleware).toHaveLength(1);
  app.addRoute(route);
  expect(await statuses()).toEqual([403, 403]);
});

it("keeps locals and path params scoped to one dispatch of a reused Request", async () => {
  const req = get("/one");
  const pause = Promise.withResolvers<void>();
  const first = new Server(
    defineRoutes([
      defineRoute({
        method: "GET",
        path: "/:id",
        middleware: [
          defineMiddleware<{ user: string }>(async (_, next) =>
            next({ user: "alice" }),
          ),
          async (_: Request, next: () => Promise<Response>) => {
            await pause.promise;
            return next();
          },
        ],
        handler: ({ user, params }) => ({ user, id: params.id }),
      }),
    ]),
  );
  const second = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/:slug",
        handler: ({ locals, params }) => ({ locals, slug: params.slug }),
      },
    ]),
  );
  const pending = first.fetch(req);
  const other = await second.fetch(req);
  pause.resolve();
  expect(await other.json()).toEqual({ locals: {}, slug: "one" });
  expect(await (await pending).json()).toEqual({ user: "alice", id: "one" });
  expect(await (await second.fetch(req)).json()).toEqual({
    locals: {},
    slug: "one",
  });
  expect(() => getRouteRegistry(req)).toThrow();
});

it("resolves explicit requests even outside or inside another app's context", async () => {
  const req = get("/one");
  const a = new Server(
    defineRoutes([{ method: "GET", path: "/one", handler: () => "ok" }]),
  );
  await a.fetch(req);
  const b = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/two",
        handler: () => getRouteRegistry(req).has("GET", "/one"),
      },
    ]),
  );
  expect(getRouteRegistry(req).has("GET", "/one")).toBe(true);
  expect(getApiSpec(req)).toEqual(a.getApiSpec());
  expect(getApiSpec(get("/unknown")).routes).toEqual([]);
  expect(await (await b.fetch(get("/two"))).text()).toBe("true");
  expect(() => getRouteRegistry(get("/other"))).toThrow();
});

it("queries statistics across different parameter names and by method", async () => {
  const app = withMonitoring(
    new Server(
      defineRoutes([
        { method: "GET", path: "/items/:id", handler: () => "ok" },
        { method: "POST", path: "/items/:slug", handler: () => "ok" },
        { method: "PUT", path: "/items/:id", handler: () => "ok" },
      ]),
    ),
    { console: false },
  );
  await app.fetch(post({}));
  expect(app.getPathStats("/items/42")?.count).toBe(1);
  expect(app.getPathStats("/items/:id")).toBeUndefined();
  for (const method of ["GET", "PUT", "PUT"])
    await app.fetch(new Request("http://localhost/items/42", { method }));
  expect(app.getPathStats("/items/42")?.count).toBe(4);
  expect(app.getPathStats("/items/42", "POST")?.count).toBe(1);
  expect(app.getPathStats("/items/42", "PUT")?.count).toBe(2);
  expect(app.getPathStats("/items/:id")?.count).toBe(3);
  expect(app.getPathStats("/items/:id", "POST")).toBeUndefined();
  expect(app.getPathStats("/items/42", "DELETE")).toBeUndefined();
});

it("keeps middleware identity visible through response hooks without sharing it on redispatch", async () => {
  type Augmented = Request & { __locals?: { account?: string }; ip?: string };
  const req = Object.assign(get("/id"), { ip: "127.0.0.1" });
  const seen: (string | undefined)[] = [];
  let n = 0;
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/id",
        middleware: [
          defineMiddleware<{ account: string }>(async (req, next) => {
            const current = req as Augmented;
            seen.push(current.__locals?.account);
            const r = await next({ account: String(++n) });
            seen.push(current.__locals?.account);
            return r;
          }),
        ],
        handler: ({ req }) => [
          (req as Augmented).ip,
          (req as Augmented).__locals?.account,
        ],
      },
    ]),
  );
  for (const id of ["1", "2"])
    expect(await (await app.fetch(req)).json()).toEqual(["127.0.0.1", id]);
  expect(seen).toEqual([undefined, "1", undefined, "2"]);
});

it("keeps direct parsing, HTTP JSON Patch and malformed body behavior distinct", async () => {
  const app = new Server(
    defineRoutes([
      { method: "POST", path: "/patch", handler: ({ body }) => ({ body }) },
    ]),
  );
  const make = (body: string) =>
    new Request("http://localhost/patch", {
      method: "POST",
      body,
      headers: { "content-type": "application/json-patch+json; charset=utf-8" },
    });
  const patch = [{ op: "replace", path: "/name", value: "new" }];
  expect(await (await app.fetch(make(JSON.stringify(patch)))).json()).toEqual({
    body: patch,
  });
  expect((await app.fetch(make("{"))).status).toBe(400);
  await expect(parseBody(make("{"))).rejects.toBeInstanceOf(SyntaxError);
});

it("rejects a second context write while the first next() is pending", async () => {
  const first = defineMiddleware<{ account: string }>(async (_, next) => {
    const response = next({ account: "alice" });
    await expect(next({ account: "bob" })).rejects.toThrow("next() called multiple times");
    return response;
  });
  const app = new Server(defineRoutes([defineRoute({
    method: "GET",
    path: "/account",
    middleware: [first, defineMiddleware(async (_, next) => {
      await Promise.resolve();
      return next();
    })] as const,
    handler: ({ locals }) => locals,
  })]));
  expect(await (await app.fetch(get("/account"))).json()).toEqual({ account: "alice" });
});

it("copies the address list on redispatch without exposing another handler's writes", async () => {
  const request = Object.assign(get("/ips"), { ip: "one", ips: ["one", "proxy"] });
  const app = new Server(defineRoutes([{
    method: "GET", path: "/ips",
    handler: ({ req }) => {
      const current = req as typeof request;
      if (req !== request) current.ips.push("changed");
      return [current.ip, current.ips];
    },
  }]));
  await app.fetch(request);
  for (let i = 0; i < 2; i++)
    expect(await (await app.fetch(request)).json()).toEqual(["one", ["one", "proxy", "changed"]]);
  expect(request.ips).toEqual(["one", "proxy"]);
});
