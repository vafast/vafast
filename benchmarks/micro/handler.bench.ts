import { defineRoute, defineRoutes } from "vafast";
import { Type } from "@sinclair/typebox";
import { BenchSuite } from "../lib/bench.ts";
import { measure, post, request } from "../lib/request.ts";

const suite = new BenchSuite("defineRoutes 生成的处理器（含 Request 构造）");
const [object, text, raw, query, body] = defineRoutes([
  defineRoute({ method: "GET", path: "/", handler: () => ({ message: "OK" }) }),
  defineRoute({ method: "GET", path: "/text", handler: () => "OK" }),
  defineRoute({
    method: "GET",
    path: "/raw",
    handler: () => new Response("OK"),
  }),
  defineRoute({
    method: "GET",
    path: "/query",
    schema: {
      query: Type.Object({ page: Type.String(), limit: Type.String() }),
    },
    handler: ({ query }) => ({ page: query.page, limit: query.limit }),
  }),
  defineRoute({
    method: "POST",
    path: "/users",
    schema: { body: Type.Object({ name: Type.String(), age: Type.Number() }) },
    handler: ({ body }) => ({ id: 1, name: body.name }),
  }),
]);
await measure(suite, "对象转 JSON", object.handler, () => request("/"), {
  message: "OK",
});
await measure(suite, "字符串", text.handler, () => request("/text"), "OK");
await measure(suite, "Response 直传", raw.handler, () => request("/raw"), "OK");
await measure(
  suite,
  "Query Schema",
  query.handler,
  () => request("/query?page=2&limit=15"),
  { page: "2", limit: "15" },
);
await measure(
  suite,
  "Body Schema",
  body.handler,
  () => post("/users", { name: "Alice", age: 25 }),
  { id: 1, name: "Alice" },
);
suite.print();
