/**
 * 路由器微基准测试
 *
 * 测试 RadixRouter 的各种操作性能
 */

import assert from "node:assert/strict";
import { BenchSuite } from "../lib/bench.ts";
import { RadixRouter } from "../../src/router/radix-tree.ts";

async function main() {
  console.log("🚀 路由器微基准测试");
  console.log("=".repeat(50));

  // 创建测试路由器
  const router = new RadixRouter();
  const handler = () => new Response("OK");

  // 注册测试路由
  const staticRoutes = [
    "/",
    "/users",
    "/users/list",
    "/api/v1/health",
    "/api/v1/status",
    "/api/v2/config",
  ];

  const dynamicRoutes = [
    "/users/:id",
    "/users/:id/profile",
    "/posts/:postId/comments/:commentId",
    "/api/v1/users/:userId/orders/:orderId",
  ];

  const wildcardRoutes = ["/files/*", "/static/*filepath", "/api/*rest"];

  // 注册所有路由
  staticRoutes.forEach((path) => router.register("GET", path, handler));
  dynamicRoutes.forEach((path) => router.register("GET", path, handler));
  wildcardRoutes.forEach((path) => router.register("GET", path, handler));

  assert.equal(router.match("GET", "/users/12345")?.params.id, "12345");
  assert.equal(
    router.match("GET", "/static/js/main.js")?.params.filepath,
    "js/main.js",
  );
  assert.equal(router.match("GET", "/files/a/b")?.params["*"], "a/b");
  assert.equal(
    router.match("GET", "/posts/100/comments/500")?.params.commentId,
    "500",
  );
  assert.equal(router.match("POST", "/users"), null);
  assert.deepEqual(router.getAllowedMethods("/users"), ["GET"]);
  assert.equal(router.match("GET", "/nonexistent/path/here"), null);
  const suite = new BenchSuite("RadixRouter 性能测试");

  // 1. 静态路由匹配
  suite.addSync({ name: "静态路由匹配 (/users)", iterations: 100000 }, () => {
    router.match("GET", "/users");
  });

  suite.addSync(
    { name: "静态路由匹配 (深层 /api/v1/health)", iterations: 100000 },
    () => {
      router.match("GET", "/api/v1/health");
    },
  );

  // 2. 动态参数匹配
  suite.addSync(
    { name: "动态参数匹配 (/users/:id)", iterations: 100000 },
    () => {
      router.match("GET", "/users/12345");
    },
  );

  suite.addSync(
    {
      name: "多参数匹配 (/posts/:postId/comments/:commentId)",
      iterations: 100000,
    },
    () => {
      router.match("GET", "/posts/100/comments/500");
    },
  );

  // 3. 通配符匹配
  suite.addSync({ name: "通配符匹配 (/files/*)", iterations: 100000 }, () => {
    router.match("GET", "/files/path/to/deep/file.txt");
  });

  suite.addSync(
    { name: "命名通配符 (/static/*filepath)", iterations: 100000 },
    () => {
      router.match("GET", "/static/assets/css/style.css");
    },
  );

  // 4. 404 不匹配
  suite.addSync({ name: "404 不匹配", iterations: 100000 }, () => {
    router.match("GET", "/nonexistent/path/here");
  });

  // 5. 方法不匹配 (仅 match)
  suite.addSync({ name: "方法不匹配 (仅 match)", iterations: 100000 }, () => {
    router.match("POST", "/users"); // 只注册了 GET
  });

  // 6. 路由注册性能
  suite.addSync({ name: "路由注册", iterations: 10000 }, () => {
    const testRouter = new RadixRouter();
    testRouter.register("GET", "/api/v1/users/:id/orders/:orderId", handler);
  });

  const paths = Array.from({ length: 10000 }, (_, i) => "/users/" + i);
  let index = 0;
  suite.addSync({ name: "轮换 10000 个 ID", iterations: 100000 }, () => {
    router.match("GET", paths[index++ % paths.length]);
  });
  suite.print();
}
await main();
