import { Server, defineRoutes, defineRoute, type Middleware } from "vafast";
import { Type } from "@sinclair/typebox";
import { BenchSuite } from "../lib/bench.ts";
import { measure, post, request } from "../lib/request.ts";

const pass: Middleware = async (_, next) => next();
const auth: Middleware = async (req, next) =>
  req.headers.has("authorization")
    ? next()
    : new Response("Unauthorized", { status: 401 });
const app = new Server(
  defineRoutes([
    { method: "GET", path: "/", handler: () => "Hello World" },
    { method: "GET", path: "/one", middleware: [pass], handler: () => "OK" },
    {
      method: "GET",
      path: "/two",
      middleware: [pass, auth],
      handler: () => "OK",
    },
    {
      method: "GET",
      path: "/users/:id",
      handler: ({ params }) => ({ id: params.id }),
    },
    {
      method: "GET",
      path: "/files/*filepath",
      handler: ({ params }) => params.filepath,
    },
    defineRoute({
      method: "POST",
      path: "/users",
      schema: {
        body: Type.Object({ name: Type.String(), email: Type.String() }),
      },
      handler: ({ body }) => ({ id: 1, ...body }),
    }),
  ]),
);
const suite = new BenchSuite("Server.fetch（含 Request 构造）");
const user = { name: "Alice", email: "alice@example.com" };
await measure(suite, "静态路由", app.fetch, () => request("/"), "Hello World");
await measure(suite, "一层中间件", app.fetch, () => request("/one"), "OK");
await measure(
  suite,
  "两层中间件",
  app.fetch,
  () => request("/two", { headers: { authorization: "token" } }),
  "OK",
);
await measure(
  suite,
  "鉴权失败",
  app.fetch,
  () => request("/two"),
  "Unauthorized",
  401,
);
await measure(suite, "动态参数", app.fetch, () => request("/users/123"), {
  id: "123",
});
await measure(suite, "POST Schema", app.fetch, () => post("/users", user), {
  id: 1,
  ...user,
});
await measure(
  suite,
  "通配符",
  app.fetch,
  () => request("/files/css/site.css"),
  "css/site.css",
);
await measure(
  suite,
  "未知路径",
  app.fetch,
  () => request("/missing"),
  undefined,
  404,
);
await measure(
  suite,
  "方法不匹配",
  app.fetch,
  () => request("/", { method: "POST" }),
  undefined,
  405,
);
suite.print();
