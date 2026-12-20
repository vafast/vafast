import { expect, it, vi } from "vitest";
import { composeMiddleware, defineRoutes, err, Server } from "../../src";
import type { Handler } from "../../src";

const request = () => new Request("http://localhost/items/1");
const route = { method: "GET", path: "/items/:id" } as const;

it("executes four layers in order, even when an inner route fails", async () => {
  const order: string[] = [];
  const app = new Server(
    defineRoutes([
      {
        ...route,
        handler: async () => {
          await Promise.resolve();
          throw err.unauthorized("denied");
        },
      },
    ]),
  );
  for (const name of ["a", "b", "c", "d"]) {
    app.use(async (_, next) => {
      order.push(name);
      const result = await next();
      order.push("-" + name);
      result.headers.append("x-trace", name);
      return result;
    });
  }
  const response = await app.fetch(request());
  expect(response.status).toBe(401);
  expect(response.headers.get("x-trace")).toBe("d, c, b, a");
  expect(order).toEqual(["a", "b", "c", "d", "-d", "-c", "-b", "-a"]);
});

it.each([false, true])(
  "catches global errors after next, async=%s",
  async (deferred) => {
    const app = new Server(defineRoutes([{ ...route, handler: () => "ok" }]));
    app.use((_, next) => {
      if (!deferred) throw err.forbidden("sync");
      return next().then(() => {
        throw err.forbidden("async");
      });
    });
    const response = await app.fetch(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      message: deferred ? "async" : "sync",
    });
  },
);

it("rejects a repeated next without running the handler twice", async () => {
  const handler = vi.fn(async () => new Response("ok"));
  const call = composeMiddleware(
    [
      async (_, next) => {
        const pending = next();
        await expect(next()).rejects.toThrow("next() called multiple times");
        return pending;
      },
    ],
    handler,
  );
  await Promise.all([call(request()), call(request())]);
  expect(handler).toHaveBeenCalledTimes(2);
});

it("honors short circuits and maps raw handler results", async () => {
  const handler = vi.fn(() => new Response("unreachable"));
  const call = composeMiddleware(
    [() => new Response(null, { status: 204 })],
    handler,
  );
  expect((await call(request())).status).toBe(204);
  expect(handler).not.toHaveBeenCalled();
  const raw = (() => ({ answer: 42 })) as unknown as Handler;
  expect(await (await composeMiddleware([], raw)(request())).json()).toEqual({
    answer: 42,
  });
});

it("awaits custom thenables and maps an envelope once", async () => {
  const app = new Server(
    defineRoutes([
      {
        ...route,
        handler: () => ({
          then(resolve: (value: unknown) => void) {
            resolve({
              status: 201,
              data: { id: 1 },
              headers: { "x-test": "1" },
            });
          },
        }),
      },
    ]),
  );
  const response = await app.fetch(request());
  expect(response.status).toBe(201);
  expect(response.headers.get("x-test")).toBe("1");
  expect(await response.json()).toEqual({ id: 1 });
});

it("keeps fetch failures asynchronous even when setup throws", async () => {
  const app = new Server(defineRoutes([{ ...route, handler: () => "ok" }]));
  const req = request();
  Object.defineProperty(req, "url", {
    get() {
      throw new Error("bad URL");
    },
  });
  await expect(app.fetch(req)).rejects.toThrow("bad URL");
});
