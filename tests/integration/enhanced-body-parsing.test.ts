import { expect, it, vi } from "vitest";
import { defineRoutes, Server, Type } from "../../src";

const post = (body?: BodyInit, type = "application/json") =>
  new Request("http://localhost/items", {
    method: "POST",
    body,
    headers: { "Content-Type": type },
  });

it.each([false, true])(
  "rejects malformed JSON before calling handler (SSE = %s)",
  async (sse) => {
    const handler = vi.fn();
    const app = new Server(
      defineRoutes([{ method: "POST", path: "/items", sse, handler }]),
    );
    for (const raw of ['{"name":', " ", "{oops}"]) {
      const res = await app.fetch(post(raw, "Application/JSON; charset=utf-8"));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 400 });
    }
    expect(handler).not.toHaveBeenCalled();
  },
);

it("distinguishes an empty request, invalid JSON and schema errors", async () => {
  const app = new Server(
    defineRoutes([
      {
        method: "POST",
        path: "/items",
        schema: { body: Type.Object({ id: Type.Number() }) },
        handler: ({ body }) => body,
      },
    ]),
  );
  for (const [body, status] of [
    [undefined, 422],
    ["", 422],
    ["{", 400],
    ["{}", 422],
    ['{"id":1}', 200],
  ] as const) {
    expect((await app.fetch(post(body))).status).toBe(status);
  }
});

it("keeps empty JSON optional, form and text bodies usable", async () => {
  const app = new Server(
    defineRoutes([
      {
        method: "POST",
        path: "/items",
        handler: ({ body }) => ({ body }),
      },
    ]),
  );
  expect(await (await app.fetch(post(""))).json()).toEqual({});
  expect(await (await app.fetch(post("你好", "text/plain"))).json()).toEqual({
    body: "你好",
  });
  expect(
    await (
      await app.fetch(post("a=1", "application/x-www-form-urlencoded"))
    ).json(),
  ).toEqual({ body: { a: "1" } });
  const form = new FormData();
  form.append("name", "file");
  form.append("file", new Blob(["123"]), "test.txt");
  const res = await app.fetch(
    new Request("http://localhost/items", { method: "POST", body: form }),
  );
  expect(await res.json()).toMatchObject({
    body: { fields: { name: "file" }, files: { file: { size: 3 } } },
  });
});

it.each(["multipart/form-data", "multipart/form-data; boundary=missing"])(
  "rejects malformed %s before invoking the handler",
  async (type) => {
    const handler = vi.fn(() => "unexpected");
    const server = new Server(
      defineRoutes([{ method: "POST", path: "/items", handler }]),
    );
    const response = await server.fetch(post("not multipart", type));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 400 });
    expect(handler).not.toHaveBeenCalled();
  },
);
