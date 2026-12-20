import { afterEach, expect, it, vi } from "vitest";
import { defineRoutes, err, json, Server, Type, VafastError } from "../../src";

afterEach(() => {
  vi.restoreAllMocks();
});

it("supports custom validation responses and preserves the default 422 details", async () => {
  const schema = {
    body: Type.Object({
      name: Type.String({ minLength: 2 }),
      age: Type.Number({ minimum: 18 }),
    }),
  };
  const app = new Server(
    defineRoutes([
      { method: "POST", path: "/default", schema, handler: () => "ok" },
      { method: "POST", path: "/custom", schema, handler: () => "ok" },
    ]),
  );
  app.use(async (req, next) => {
    const res = await next();
    return req.url.endsWith("/custom") && res.status === 422
      ? json({ customError: true, details: (await res.json()).details }, 400)
      : res;
  });
  for (const path of ["/custom", "/default"]) {
    const res = await app.fetch(
      new Request("http://localhost" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "a", age: 16 }),
      }),
    );
    expect(res.status).toBe(path === "/custom" ? 400 : 422);
    const data = await res.json();
    expect(data.details.map((d: { field: string }) => d.field)).toEqual([
      "name",
      "age",
    ]);
    expect(path === "/custom" ? data.customError : data.code).toBe(
      path === "/custom" ? true : 422,
    );
  }
});

it("maps global business errors on successful, preflight and missing routes", async () => {
  const app = new Server(
    defineRoutes([{ method: "GET", path: "/", handler: () => "ok" }]),
  );
  app.use(async () => {
    throw err.unauthorized("sign in", 40101);
  });
  for (const [method, path] of [
    ["GET", "/"],
    ["OPTIONS", "/"],
    ["POST", "/"],
    ["GET", "/missing"],
  ]) {
    const res = await app.fetch(
      new Request("http://localhost" + path, { method }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ code: 40101, message: "sign in" });
  }
});

it("keeps unexpected errors private and permits global response decoration", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/unknown",
        handler: () => {
          throw new Error("private");
        },
      },
      {
        method: "GET",
        path: "/hidden",
        handler: () => {
          throw new VafastError("private");
        },
      },
      {
        method: "GET",
        path: "/public",
        handler: () => {
          throw err.forbidden("public");
        },
      },
    ]),
  );
  app.use(async (_, next) => {
    const res = await next();
    res.headers.set("x-processed", "1");
    return res;
  });
  for (const path of ["/unknown", "/hidden", "/public"]) {
    const res = await app.fetch(new Request("http://localhost" + path));
    expect(res.headers.get("x-processed")).toBe("1");
    expect(res.status).toBe(path === "/public" ? 403 : 500);
    const body = await res.text();
    expect(body).not.toContain("private");
    if (path === "/public") expect(body).toContain("public");
  }
  expect(log).toHaveBeenCalledTimes(2);
});
