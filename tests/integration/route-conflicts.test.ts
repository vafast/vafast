import { afterEach, expect, it, vi } from "vitest";
import {
  Server,
  defineRoutes,
  getApiSpec,
  getRoute,
  getRouteRegistry,
} from "../../src";

afterEach(() => {
  vi.restoreAllMocks();
});

it("warns for duplicate endpoints and overlapping terminal wildcards, not different methods", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const app = new Server(
    defineRoutes([
      { method: "GET", path: "/users/:id", handler: () => "get" },
      { method: "PUT", path: "/users/:id", handler: () => "put" },
    ]),
  );
  expect(warn).not.toHaveBeenCalled();
  app.addRoutes(
    defineRoutes([
      { method: "GET", path: "/users/*", handler: () => "wild" },
      { method: "GET", path: "/users/:id", handler: () => "last" },
    ]),
  );
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("潜在路由冲突"));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("覆盖"));
  expect(
    await (await app.fetch(new Request("http://localhost/users/42"))).text(),
  ).toBe("last");
});

it("keeps existing registry references up to date after single and bulk registration", async () => {
  const app = new Server(
    defineRoutes([{ method: "GET", path: "/api-spec", handler: getApiSpec }]),
  );
  const registry = getRouteRegistry();
  const [one, two] = defineRoutes([
    { method: "GET", path: "/items/one", handler: () => "one" },
    { method: "POST", path: "/items/two", handler: () => "two" },
  ]);
  app.addRoute(one);
  app.addRoutes([two]);
  expect(registry.get("GET", one.path)?.path).toBe(one.path);
  expect(registry.getByCategory("items")).toHaveLength(2);
  expect(getApiSpec([]).routes).toEqual([]);
  expect(getApiSpec([two]).routes).toHaveLength(1);
  const spec = await app.fetch(new Request("http://localhost/api-spec"));
  expect((await spec.json()).routes).toEqual(getApiSpec().routes);
  expect(getApiSpec().routes).toHaveLength(2);
});

it("removes stale metadata when parameter names change on replacement", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const app = new Server(
    defineRoutes([
      { method: "GET", path: "/posts/:old", name: "old", handler: () => "old" },
    ]),
  );
  const registry = getRouteRegistry();
  app.addRoute(
    defineRoutes([
      {
        method: "GET",
        path: "/posts/:id",
        name: "new",
        handler: ({ params }) => params.id,
      },
    ])[0],
  );
  expect(registry.has("GET", "/posts/:old")).toBe(false);
  expect(registry.getByCategory("posts").map((r) => r.name)).toEqual(["new"]);
  expect(app.getRoutesWithMeta().map((r) => r.name)).toEqual(["new"]);
  expect(
    await (await app.fetch(new Request("http://localhost/posts/7"))).text(),
  ).toBe("7");
});

it("adding a route updates its owner without selecting a different global app", () => {
  const a = new Server(
    defineRoutes([{ method: "GET", path: "/a", handler: () => "a" }]),
  );
  const b = new Server(
    defineRoutes([{ method: "GET", path: "/b", handler: () => "b" }]),
  );
  a.addRoute(
    defineRoutes([{ method: "GET", path: "/more", handler: () => "ok" }])[0],
  );
  expect(a.getApiSpec().routes.map((r) => r.path)).toEqual(["/a", "/more"]);
  expect(getApiSpec().routes).toEqual(b.getApiSpec().routes);
});

it("does not expose mutable middleware arrays that diverge from compiled routes", () => {
  const server = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/",
        middleware: [
          async (_: Request, next: () => Promise<Response>) => next(),
        ],
        handler: () => "ok",
      },
    ]),
  );
  const routes = server.getRoutesWithMeta();
  expect(Object.isFrozen(routes[0].middleware)).toBe(true);
  routes.pop();
  expect(server.getRoutesWithMeta()).toHaveLength(1);
});

it("resolves middleware metadata against the matched path and method only during dispatch", async () => {
  const check = async (req: Request, next: () => Promise<Response>) => {
    const path = new URL(req.url).pathname;
    if (getRoute(req.method, path)?.permission === "private")
      return new Response("blocked", { status: 403 });
    return next();
  };
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/items/new",
        permission: "private",
        handler: () => "static",
      },
      {
        method: "GET",
        path: "/items/:id",
        permission: "private",
        handler: () => "item",
      },
      { method: "POST", path: "/items/:slug", handler: () => "create" },
      {
        method: "GET",
        path: "/assets/*",
        permission: "private",
        handler: () => "asset",
      },
    ]),
  );
  app.use(check);
  for (const path of [
    "/items/new/",
    "/items//new",
    "/items/%41",
    "/assets/css/a.css",
  ]) {
    expect(
      (await app.fetch(new Request("http://localhost" + path))).status,
    ).toBe(403);
  }
  const send = (path: string, method: string) =>
    app.fetch(new Request("http://localhost" + path, { method }));
  expect((await send("/items/42", "POST")).status).toBe(200);
  expect((await send("/items/new/", "POST")).status).toBe(405);
  expect((await send("/items/42", "OPTIONS")).status).toBe(204);
  expect(getRoute("GET", "/items/42")).toBeUndefined();
  expect(getRouteRegistry().get("GET", "/items/42")).toBeUndefined();
});
