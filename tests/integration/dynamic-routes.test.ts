import { expect, it, vi } from "vitest";
import { defineMiddleware, defineRoutes, Server } from "../../src";

const app = new Server(
  defineRoutes([
    { method: "GET", path: "/users/new/edit", handler: () => "edit" },
    {
      method: "GET",
      path: "/users/:id/posts",
      handler: ({ params }) => params.id,
    },
    { method: "GET", path: "/users/new", handler: () => "new" },
    {
      method: "GET",
      path: "/users/:userId",
      middleware: [
        defineMiddleware(async (_, next) => {
          const res = await next();
          res.headers.set("x-method", "GET");
          return res;
        }),
      ],
      handler: ({ params }) => params.userId,
    },
    {
      method: "PUT",
      path: "/users/:id",
      handler: ({ params }) => params.id,
      middleware: [
        defineMiddleware(async (_, next) => {
          const res = await next();
          res.headers.set("x-method", "PUT");
          return res;
        }),
      ],
    },
    {
      method: "DELETE",
      path: "/users/*rest",
      handler: ({ params }) => params.rest,
    },
    {
      method: "GET",
      path: "/files/*file",
      handler: ({ params }) => params.file,
    },
    { method: "GET", path: "/files/:name", handler: () => "param" },
    { method: "GET", path: "/files/latest", handler: () => "static" },
    {
      method: "POST",
      path: "/api/:version/users/:id/posts/:post",
      handler: ({ params }) =>
        [params.version, params.id, params.post].join("/"),
    },
  ]),
);

it.each([
  ["GET", "/users/new", "new"],
  ["GET", "/users/new/posts", "new"],
  ["GET", "/users/42", "42"],
  ["PUT", "/users/42", "42"],
  ["DELETE", "/users/new/more", "new/more"],
  ["GET", "/files/latest", "static"],
  ["GET", "/files/one", "param"],
  ["GET", "/files/one/two", "one/two"],
  ["POST", "/api/v1/users/42/posts/a?key=value", "v1/42/a"],
])(
  "%s %s matches the most specific complete path",
  async (method, path, body) => {
    const response = await app.fetch(
      new Request("http://localhost" + path, { method }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(body);
  },
);

it.each([
  ["POST", "/users/new/posts", 405, "GET"],
  ["DELETE", "/users/new/posts", 405, "GET"],
  ["DELETE", "/users/42", 405, "GET, PUT"],
  ["OPTIONS", "/users/42", 204, "GET, PUT"],
  ["PUT", "/users/new", 405, "GET"],
  ["DELETE", "/users/new", 405, "GET"],
  ["OPTIONS", "/users/new/posts", 204, "GET"],
  ["POST", "/users/new", 405, "GET"],
  ["OPTIONS", "/users/new", 204, "GET"],
  ["OPTIONS", "/missing", 404, null],
  ["GET", "/users", 404, null],
])(
  "%s %s only allows methods on the selected path",
  async (method, path, status, allow) => {
    const res = await app.fetch(
      new Request("http://localhost" + path, { method }),
    );
    expect(res.status).toBe(status);
    expect(res.headers.get("allow")).toBe(allow);
    if (status === 405) {
      expect((await res.json()).allowedMethods).toEqual(allow?.split(", "));
    }
  },
);

it.each([
  ["/users/42", "GET", "GET, PUT"],
  ["/users/new", null, "GET"],
])(
  "preflight only uses middleware from the selected path %s",
  async (path, expected, allow) => {
    const res = await app.fetch(
      new Request("http://localhost" + path, {
        method: "OPTIONS",
        headers: { "Access-Control-Request-Method": "PUT" },
      }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("allow")).toBe(allow);
    expect(res.headers.get("x-method")).toBe(expected);
  },
);

it("retains the original parameter names per method", () => {
  expect(app.getRoutes()).toEqual(
    expect.arrayContaining([
      { method: "GET", path: "/users/:userId" },
      { method: "PUT", path: "/users/:id" },
    ]),
  );
});

it("does not call a less specific handler or middleware on method mismatch", async () => {
  const remove = vi.fn(() => "deleted");
  const middleware = vi.fn(defineMiddleware(async (_, next) => next()));
  const server = new Server(
    defineRoutes([
      {
        method: "DELETE",
        path: "/items/:id",
        middleware: [middleware],
        handler: remove,
      },
      { method: "DELETE", path: "/items/*rest", handler: remove },
    ]),
  );
  server.addRoute(
    defineRoutes([
      { method: "POST", path: "/items/reorder", handler: () => "ok" },
    ])[0],
  );
  server.use(async (_, next) => next());
  const response = await server.fetch(
    new Request("http://localhost/items/reorder", { method: "DELETE" }),
  );
  expect(response.status).toBe(405);
  expect(response.headers.get("allow")).toBe("POST");
  expect(middleware).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it("backtracks through an unfinished dynamic branch to the wildcard", async () => {
  const server = new Server(
    defineRoutes([
      { method: "PUT", path: "/a/:id/edit", handler: () => "edit" },
      { method: "GET", path: "/a/*rest", handler: ({ params }) => params.rest },
    ]),
  );
  const url = "http://localhost/a/42";
  expect(await (await server.fetch(new Request(url))).text()).toBe("42");
  const res = await server.fetch(new Request(url, { method: "PUT" }));
  expect(res.status).toBe(405);
  expect(res.headers.get("allow")).toBe("GET");
});

it("does not fall through to a dynamic OPTIONS handler when a static path exists", async () => {
  const server = new Server(
    defineRoutes([
      { method: "OPTIONS", path: "/items/:id", handler: () => "dynamic" },
      { method: "GET", path: "/items/new", handler: () => "new" },
    ]),
  );
  const options = (id: string) =>
    server.fetch(
      new Request("http://localhost/items/" + id, { method: "OPTIONS" }),
    );
  expect(await (await options("42")).text()).toBe("dynamic");
  const res = await options("new");
  expect(res.status).toBe(204);
  expect(res.headers.get("allow")).toBe("GET");
});

it("preserves the original preflight policy while POST still enforces its own auth", async () => {
  const auth = vi.fn(async () => new Response("unauthorized", { status: 403 }));
  const server = new Server(
    defineRoutes([
      { method: "GET", path: "/shared", handler: () => "ok" },
      {
        method: "POST",
        path: "/shared",
        middleware: [auth],
        handler: () => "write",
      },
    ]),
  );
  const url = "https://example.test/shared";
  const options = await server.fetch(
    new Request(url, {
      method: "OPTIONS",
      headers: {
        Origin: "https://other.test",
        "Access-Control-Request-Method": "POST",
      },
    }),
  );
  expect(options.status).toBe(204);
  expect(options.headers.get("allow")).toBe("GET, POST");
  expect(auth).not.toHaveBeenCalled();
  expect(
    (await server.fetch(new Request(url, { method: "POST" }))).status,
  ).toBe(403);
  expect(auth).toHaveBeenCalledTimes(1);
});
