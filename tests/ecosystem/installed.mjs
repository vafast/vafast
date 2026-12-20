// Run in an isolated installation so every plugin imports the package under test.
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { Server, defineRoutes, serve } from "vafast";
import { authenticateJwt, authenticateApiKey } from "@vafast/auth-middleware";
import { permission, createLocalsResolver } from "@vafast/permission";
import { cors } from "@vafast/cors";
import { requestId, getRequestId } from "@vafast/request-id";
import { requestLogger } from "@vafast/request-logger";
import { createLogger } from "@vafast/logger";
import { rateLimit } from "@vafast/rate-limit";
import { webhook } from "@vafast/webhook";

const client = {
  async verifyJwt(id) {
    return { data: { id, serviceAccess: { granted: id !== "waiting" } } };
  },
  async verifyApiKey(id) {
    return { data: { userInfo: { id }, apiKey: { id } } };
  },
};
const authorize = permission({
  resolve: createLocalsResolver({
    mapLocals: ({ userInfo }) => ({
      grants: userInfo?.id === "alice" ? ["items.read"] : [],
    }),
  }),
});
const origin = "https://client.example";
const headers = (id) => ({
  origin,
  "x-request-id": "trace-1",
  ...(id ? { authorization: "Bearer " + id } : {}),
});
async function listen(app) {
  const service = serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
  await once(service.server, "listening");
  return { service, url: "http://127.0.0.1:" + service.port };
}

test("HTTP CORS, trace ID, JWT, permission and API key share the current identity", async () => {
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/items",
        permission: "items.read",
        middleware: [authenticateJwt(client), authorize],
        handler: ({ req, userInfo, requestId }) => [
          userInfo.id,
          req.__locals.userInfo.id,
          getRequestId(req),
          requestId,
        ],
      },
      {
        method: "GET",
        path: "/items/:id",
        permission: "items.read",
        middleware: [authenticateJwt(client), authorize],
        handler: () => "item",
      },
      {
        method: "GET",
        path: "/key",
        middleware: [authenticateApiKey(client)],
        handler: ({ apiKey }) => apiKey.id,
      },
    ]),
  );
  app.use(cors());
  app.use(requestId());
  const { service, url } = await listen(app);
  try {
    for (const [id, status] of [
      [undefined, 401],
      ["waiting", 403],
      ["bob", 403],
      ["alice", 200],
    ]) {
      const response = await fetch(url + "/items", { headers: headers(id) });
      assert.equal(response.status, status);
      assert.equal(response.headers.get("access-control-allow-origin"), origin);
      assert.equal(response.headers.get("x-request-id"), "trace-1");
      if (status === 200)
        assert.deepEqual(await response.json(), [
          "alice",
          "alice",
          "trace-1",
          "trace-1",
        ]);
      else await response.text();
    }
    for (const suffix of ["/items/", "//items", "/items/42", "/items//42/"]) {
      for (const [user, status] of [
        ["bob", 403],
        ["alice", 200],
      ]) {
        const response = await fetch(url + suffix, { headers: headers(user) });
        assert.equal(response.status, status, suffix);
        await response.text();
      }
    }
    const pre = await fetch(url + "/items", {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET" },
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), origin);
    assert.equal(
      await (
        await fetch(url + "/key", { headers: headers("client:fixture") })
      ).text(),
      "client",
    );
  } finally {
    await service.shutdown();
  }
});

test("rate limit short circuits the second request", async () => {
  let hits = 0;
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/",
        middleware: [rateLimit({ max: 1, generator: () => "fixture" })],
        handler: () => ++hits,
      },
    ]),
  );
  for (const status of [200, 429]) {
    const response = await app.fetch(new Request("http://localhost/"));
    assert.equal(response.status, status);
  }
  assert.equal(hits, 1);
});

test("HTTP rate limiting uses the socket address unless the proxy is trusted", async () => {
  for (const trustProxy of [false, true]) {
    const keys = [];
    const limit = rateLimit({
      max: 1,
      generator(req) {
        assert.equal(req.ips, req.ips);
        assert.equal(req.ip, req.ips[0]);
        keys.push(req.ip);
        return req.ip;
      },
    });
    const app = new Server(defineRoutes([
      { method: "GET", path: "/", middleware: [limit], handler: () => "ok" },
    ]));
    const service = serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch, trustProxy });
    await once(service.server, "listening");
    try {
      const addresses = ["192.0.2.1", "192.0.2.2", "192.0.2.1"];
      const statuses = [];
      for (const address of addresses) {
        const response = await fetch("http://127.0.0.1:" + service.port, {
          headers: { "x-forwarded-for": address + ", 192.0.2.3" },
        });
        statuses.push(response.status);
        await response.text();
      }
      assert.deepEqual(keys, trustProxy ? addresses : addresses.map(() => "127.0.0.1"));
      assert.deepEqual(statuses, trustProxy ? [200, 200, 429] : [200, 429, 429]);
    } finally {
      await service.shutdown();
    }
  }
});

test("request logs and webhook keep POST body and response readable", async () => {
  const logs = [],
    events = [];
  const sink = await listen({
    fetch: async (req) => {
      logs.push(await req.json());
      return new Response("ok");
    },
  });
  try {
    const logger = createLogger({
      pretty: false,
      pinoOptions: { enabled: false },
    });
    const app = new Server(
      defineRoutes([
        {
          method: "POST",
          path: "/change",
          middleware: [authenticateJwt(client)],
          webhook: { eventKey: "items.changed" },
          handler: ({ body }) => ({ id: body.id }),
        },
        {
          method: "GET",
          path: "/changed/:id",
          log: false,
          webhook: { eventKey: "items.dynamic" },
          handler: ({ params }) => ({ id: params.id }),
        },
        { method: "GET", path: "/quiet/:id", log: false, handler: () => "ok" },
        { method: "GET", path: "/quiet", log: false, handler: () => "ok" },
      ]),
    );
    app.use(requestId());
    app.use(
      requestLogger({
        url: sink.url,
        service: "test",
        stdout: { enabled: false },
        getUserId: ({ req }) => req.__locals?.userInfo?.id,
      }),
    );
    app.use(
      webhook({
        logger,
        storage: {
          async findSubscriptions(_, key) {
            events.push(key);
            return [];
          },
        },
      }),
    );
    const { service, url } = await listen(app);
    try {
      const r = await fetch(url + "/change", {
        method: "POST",
        headers: { ...headers("alice"), "content-type": "application/json" },
        body: '{"id":42}',
      });
      assert.deepEqual(await r.json(), { id: 42 });
      assert.equal(await (await fetch(url + "/quiet")).text(), "ok");
      assert.equal(await (await fetch(url + "/quiet/42")).text(), "ok");
      assert.deepEqual(await (await fetch(url + "/changed/42")).json(), {
        id: "42",
      });
      for (let i = 0; i < 100 && (!logs.length || events.length < 2); i++)
        await delay(10);
    } finally {
      await service.shutdown();
    }
    assert.deepEqual(events.sort(), ["items.changed", "items.dynamic"]);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].userId, "alice");
    assert.equal(logs[0].traceId, "trace-1");
    assert.equal(logs[0].body.id, 42);
    assert.equal(logs[0].response.id, 42);
  } finally {
    await sink.service.shutdown();
  }
});

test(
  "overlapping requests keep identity, permissions, logs and limits local to each app",
  { timeout: 10000 },
  async () => {
    const logs = [];
    const sink = await listen({
      fetch: async (req) => {
        logs.push(await req.json());
        return new Response("ok");
      },
    });
    const services = [];
    const handled = [];
    let active = 0,
      peak = 0;
    try {
      for (const name of ["east", "west"]) {
        const app = new Server(
          defineRoutes([
            {
              method: "POST",
              path: "/orders/:id",
              permission: name + ".write",
              log: name === "east",
              middleware: [
                authenticateJwt(client),
                permission({
                  resolve: createLocalsResolver({
                    mapLocals: ({ userInfo }) => ({
                      grants: [userInfo.id.split("-")[0] + ".write"],
                    }),
                  }),
                }),
              ],
              async handler({ req, body, params, userInfo, requestId }) {
                peak = Math.max(peak, ++active);
                await delay(5);
                active--;
                handled.push(requestId);
                return [
                  name,
                  params.id,
                  body.seq,
                  userInfo.id,
                  req.__locals.userInfo.id,
                  getRequestId(req),
                  requestId,
                ];
              },
            },
          ]),
        );
        app.use(cors());
        app.use(requestId());
        app.use(
          rateLimit({
            max: 1,
            generator: (req) => req.headers.get("x-client"),
          }),
        );
        app.use(
          requestLogger({
            url: sink.url,
            service: name,
            stdout: { enabled: false },
            getUserId: ({ req }) => req.__locals?.userInfo?.id,
          }),
        );
        services.push({ name, ...(await listen(app)) });
      }
      async function send({ name, url }, i, expected) {
        const trace = name + "-" + i + "-" + expected;
        const user =
          expected === 401
            ? undefined
            : (expected === 403 ? "guest" : name) + "-" + i;
        const response = await fetch(url + "/orders/" + i, {
          method: "POST",
          headers: {
            ...headers(user),
            "x-client": String(i),
            "x-request-id": trace,
            "content-type": "application/json",
          },
          body: JSON.stringify({ seq: i }),
        });
        assert.equal(response.status, expected, trace);
        assert.equal(response.headers.get("x-request-id"), trace);
        assert.equal(
          response.headers.get("access-control-allow-origin"),
          origin,
        );
        if (expected === 200)
          assert.deepEqual(await response.json(), [
            name,
            String(i),
            i,
            user,
            user,
            trace,
            trace,
          ]);
        else await response.text();
      }
      const ids = Array.from({ length: 32 }, (_, i) => i);
      const status = (i) => [200, 401, 403, 200][i % 4];
      await Promise.all(
        ids.flatMap((i) => services.map((s) => send(s, i, status(i)))),
      );
      await Promise.all(services.map((s) => send(s, 0, 429)));
      assert.ok(peak > 1, "requests must overlap");
      assert.deepEqual(
        handled.sort(),
        ids
          .filter((i) => status(i) === 200)
          .flatMap((i) => services.map(({ name }) => name + "-" + i + "-200"))
          .sort(),
      );
      for (let i = 0; i < 100 && logs.length < ids.length; i++) await delay(10);
      assert.deepEqual(
        logs.map((log) => log.traceId).sort(),
        ids.map((i) => "east-" + i + "-" + status(i)).sort(),
      );
      for (const log of logs) {
        assert.equal(log.service, "east");
        const i = log.body.seq;
        assert.equal(log.traceId, "east-" + i + "-" + log.status);
        if (log.status === 200) {
          assert.equal(log.userId, "east-" + i);
          assert.equal(log.response[5], log.traceId);
        }
      }
    } finally {
      await Promise.all(services.map(({ service }) => service.shutdown()));
      await sink.service.shutdown();
    }
  },
);
