import { Server, defineRoutes, defineRoute } from "vafast";
import { Type } from "@sinclair/typebox";
import { BenchSuite } from "../lib/bench.ts";
import { measure, post, request } from "../lib/request.ts";

const users = "/api/v1/users";
const user = { name: "Alice", email: "alice@example.com" };
const app = new Server(
  defineRoutes([
    { method: "GET", path: "/health", handler: () => "OK" },
    {
      method: "GET",
      path: users,
      handler: () => [
        { id: 1, name: "Alice" },
        { id: 2, name: "Bob" },
      ],
    },
    {
      method: "GET",
      path: users + "/:id",
      handler: ({ params }) => ({ id: params.id }),
    },
    defineRoute({
      method: "POST",
      path: users,
      schema: {
        body: Type.Object({ name: Type.String(), email: Type.String() }),
      },
      handler: ({ body }) => ({ id: 3, ...body }),
    }),
    {
      method: "GET",
      path: "/api/v1/organizations/:orgId/projects/:projectId/tasks/:taskId",
      handler: ({ params }) => ({ ...params }),
    },
    {
      method: "GET",
      path: "/static/*filepath",
      handler: ({ params }) => params.filepath,
    },
  ]),
);
app.use(async (_, next) => next());
const suite = new BenchSuite("进程内请求，不含网络");
const cases = [
  ["健康检查", () => request("/health"), "OK"],
  [
    "列表",
    () => request(users),
    [
      { id: 1, name: "Alice" },
      { id: 2, name: "Bob" },
    ],
  ],
  ["单参数", () => request(users + "/123"), { id: "123" }],
  ["创建用户", () => post(users, user), { id: 3, ...user }],
  [
    "多参数",
    () => request("/api/v1/organizations/1/projects/2/tasks/3"),
    { orgId: "1", projectId: "2", taskId: "3" },
  ],
  ["通配符", () => request("/static/css/site.css"), "css/site.css"],
] as const;
for (const [name, make, expected] of cases)
  await measure(suite, name, app.fetch, make, expected);
// Each iteration completes exactly one batch. Report batches/s separately.
const mixed = new BenchSuite("混合请求（批次/秒，每批 200 次请求）");
for (const concurrency of [1, 10, 50, 100, 200]) {
  await mixed.add(
    { name: "并发 " + concurrency, warmup: 2, iterations: 20 },
    async () => {
      await Promise.all(
        Array.from({ length: concurrency }, async (_, i) => {
          for (let j = i; j < 200; j += concurrency) {
            if ((await app.fetch(cases[j % cases.length][1]())).status !== 200)
              throw Error("mixed request failed");
          }
        }),
      );
    },
  );
}
suite.print();
mixed.print();
