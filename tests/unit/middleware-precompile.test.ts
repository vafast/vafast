// tests/unit/middleware-precompile.test.ts
/**
 * 中间件功能测试
 *
 * 测试中间件链的正常工作
 */

import { describe, it, expect } from "vitest";
import { Server, defineRoutes } from "../../src";
import type { Middleware } from "../../src/types";

describe("中间件功能测试", () => {
  describe("基础功能测试", () => {
    it("无中间件路由应该正常工作", async () => {
      const routes = defineRoutes([
        {
          method: "GET",
          path: "/",
          handler: () => ({ message: "Hello" }),
        },
        {
          method: "GET",
          path: "/users/:id",
          handler: ({ params }) => ({ id: params.id }),
        },
      ]);

      const server = new Server(routes);

      // 测试基础路由
      const res1 = await server.fetch(new Request("http://localhost/"));
      expect(res1.status).toBe(200);
      const data1 = await res1.json();
      expect(data1).toEqual({ message: "Hello" });

      // 测试带参数路由
      const res2 = await server.fetch(
        new Request("http://localhost/users/123"),
      );
      expect(res2.status).toBe(200);
      const data2 = await res2.json();
      expect(data2).toEqual({ id: "123" });
    });

    it("带路由中间件的路由应该正常工作", async () => {
      const testMiddleware: Middleware = async (req, next) => {
        (req as unknown as Record<string, unknown>).__test = "middleware-ok";
        return next();
      };

      const routes = defineRoutes([
        {
          method: "GET",
          path: "/protected",
          middleware: [testMiddleware],
          handler: ({ req }) => ({
            test: (req as unknown as Record<string, unknown>).__test,
          }),
        },
      ]);

      const server = new Server(routes);

      const res = await server.fetch(new Request("http://localhost/protected"));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toEqual({ test: "middleware-ok" });
    });

    it("带全局中间件应该正常工作", async () => {
      const globalMiddleware: Middleware = async (req, next) => {
        (req as unknown as Record<string, unknown>).__global = "global-ok";
        return next();
      };

      const routes = defineRoutes([
        {
          method: "GET",
          path: "/with-global",
          handler: ({ req }) => ({
            global: (req as unknown as Record<string, unknown>).__global,
          }),
        },
      ]);

      const server = new Server(routes);
      server.use(globalMiddleware);

      const res = await server.fetch(
        new Request("http://localhost/with-global"),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toEqual({ global: "global-ok" });
    });
  });

  describe("边界情况测试", () => {
    it("404 路由应该正常返回", async () => {
      const server = new Server([]);

      const res = await server.fetch(new Request("http://localhost/not-found"));
      expect(res.status).toBe(404);
    });

    it("405 方法不允许应该正常返回", async () => {
      const routes = defineRoutes([
        {
          method: "GET",
          path: "/only-get",
          handler: () => ({ ok: true }),
        },
      ]);

      const server = new Server(routes);

      const res = await server.fetch(
        new Request("http://localhost/only-get", { method: "POST" }),
      );
      expect(res.status).toBe(405);
    });

    it("通配符路由应该正常工作", async () => {
      const routes = defineRoutes([
        {
          method: "GET",
          path: "/files/*",
          handler: ({ params }) => ({
            file: params["*"],
          }),
        },
      ]);

      const server = new Server(routes);

      const res = await server.fetch(
        new Request("http://localhost/files/path/to/file.txt"),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data).toEqual({ file: "path/to/file.txt" });
    });
  });
});

it("keeps compiled middleware isolated across requests and refreshes it after use/addRoute", async () => {
  const trace: Middleware = async (req, next) => {
    const response = await next();
    response.headers.append("x-trace", "route");
    return response;
  };
  const routes = defineRoutes([
    { method: "GET", path: "/old/:id", middleware: [trace], handler: ({params}) => params.id },
    { method: "GET", path: "/new/:id", middleware: [trace], handler: ({params}) => params.id },
    { method: "GET", path: "/batch/:id", middleware: [trace], handler: ({params}) => params.id },
  ]);
  const server = new Server([routes[0]]);
  const call = (url: string) => server.fetch(new Request("http://localhost/" + url));
  const before = call("old/first");
  server.use(async (_, next) => {
    await Promise.resolve();
    const res = await next();
    res.headers.append("x-trace", "global");
    return res;
  });
  server.addRoute(routes[1]);
  server.addRoutes([routes[2]]);
  expect((await before).headers.get("x-trace")).toBe("route");
  await Promise.all(Array.from({ length: 90 }, async (_, i) => {
    const res = await call(["old", "new", "batch"][i % 3] + "/" + i);
    expect(await res.text()).toBe(String(i));
    expect(res.headers.get("x-trace")).toBe("route, global");
  }));
});
