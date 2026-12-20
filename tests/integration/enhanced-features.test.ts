import { expect, it } from "vitest";
import {
  defineRoutes,
  empty,
  html,
  json,
  Server,
  stream,
  text,
} from "../../src";

it.each([
  new Headers({ "x-check": "yes" }),
  [["x-check", "yes"]] as [string, string][],
  { "X-Check": "yes" },
])("preserves HeadersInit values in response helpers: %j", (headers) => {
  const responses = [
    json({}, 200, headers),
    text("ok", 200, headers),
    html("ok", 200, headers),
    stream(
      new ReadableStream({
        start(c) {
          c.close();
        },
      }),
      200,
      headers,
    ),
    empty(204, headers),
  ];
  for (const res of responses) expect(res.headers.get("x-check")).toBe("yes");
});

it("respects custom content type, repeated cookies and caller-owned headers", async () => {
  const headers = new Headers({ "content-type": "application/problem+json" });
  headers.append("set-cookie", "a=1");
  headers.append("set-cookie", "b=2");
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/normalize/test",
        handler: () => ({ data: { ok: true }, status: 201, headers }),
      },
    ]),
  );
  const res = await app.fetch(
    new Request("http://localhost//normalize//test/"),
  );
  expect(res.status).toBe(201);
  expect(res.headers.get("content-type")).toBe("application/problem+json");
  expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  const input = new Headers();
  json({}, 200, input);
  expect(input.has("content-type")).toBe(false);
});
