// Requires the middleware candidates. Run from an isolated package installation.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import test from "node:test";
import { Server, defineRoutes, serve } from "vafast";
import { rateLimit } from "@vafast/rate-limit";
import { requestLogger } from "@vafast/request-logger";
import { generateSignature, getClientIp } from "@vafast/webhook";

test("synchronous Webhook signatures match Node with UTF-8 input", () => {
  for (const [secret, body] of [["a", ""], ["密钥".repeat(30), '{"msg":"你好🌍"}']]) {
    assert.equal(generateSignature(body, secret), createHmac("sha256", secret).update(body).digest("hex"));
  }
});

test("raw Fetch requests retain header fallback", () => {
  const req = new Request("https://local.test", { headers: { "x-forwarded-for": "192.0.2.1, 192.0.2.2" } });
  assert.equal(getClientIp(req), "192.0.2.1");
});

for (const trustProxy of [false, true]) {
  test("default rate limit, logs and Webhook respect trustProxy=" + trustProxy, async () => {
    const logs = [], tasks = [];
    const sink = serve({
      hostname: "127.0.0.1", port: 0,
      fetch: async (req) => { logs.push(await req.json()); return new Response("ok"); },
    });
    await once(sink.server, "listening");
    const app = new Server(defineRoutes([{
      method: "GET", path: "/items", middleware: [rateLimit({ max: 1 })],
      handler: ({ req }) => [req.ip, getClientIp(req)],
    }]));
    app.use(requestLogger({
      url: "http://127.0.0.1:" + sink.port, service: "test",
      stdout: { enabled: false }, waitUntil: (task) => tasks.push(task),
    }));
    const service = serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch, trustProxy });
    await once(service.server, "listening");
    try {
      const addresses = ["192.0.2.1", "192.0.2.2", "192.0.2.1"];
      const statuses = [];
      for (const ip of addresses) {
        const res = await fetch("http://127.0.0.1:" + service.port + "/items", {
          headers: { "x-real-ip": "192.0.2.99", "x-forwarded-for": ip + ", 192.0.2.3" },
        });
        statuses.push(res.status);
        const expected = trustProxy ? ip : "127.0.0.1";
        if (res.ok) assert.deepEqual(await res.json(), [expected, expected]);
        else await res.text();
        await Promise.all(tasks);
      }
      assert.deepEqual(statuses, trustProxy ? [200, 200, 429] : [200, 429, 429]);
      assert.equal(tasks.length, 3);
      assert.deepEqual(logs.map((x) => x.clientIp), trustProxy ? addresses : addresses.map(() => "127.0.0.1"));
    } finally {
      await service.shutdown();
      await sink.shutdown();
    }
  });
}

test("logger records a chunked 413 without invoking authentication", { timeout: 5000 }, async () => {
  const recorded = Promise.withResolvers();
  const sink = serve({
    hostname: "127.0.0.1", port: 0,
    fetch: async (req) => {
      recorded.resolve(await req.json());
      return new Response("ok");
    },
  });
  await once(sink.server, "listening");
  let checks = 0;
  const app = new Server(defineRoutes([{
    method: "POST", path: "/write",
    middleware: [async (_, next) => { checks++; return next(); }],
    handler: () => "unexpected",
  }]));
  app.use(requestLogger({
    url: "http://127.0.0.1:" + sink.port, service: "test",
    stdout: { enabled: false },
  }));
  const service = serve({ hostname: "127.0.0.1", port: 0, bodyLimit: 6, fetch: app.fetch });
  await once(service.server, "listening");
  try {
    const req = request("http://127.0.0.1:" + service.port + "/write", {
      method: "POST", agent: false,
      headers: { "content-type": "application/json", "transfer-encoding": "chunked" },
    });
    const response = once(req, "response");
    req.write('{"a":');
    req.end("1}");
    const [res] = await response;
    let body = "";
    for await (const chunk of res) body += chunk;
    assert.equal(res.statusCode, 413);
    assert.equal(JSON.parse(body).limit, 6);
    const log = await recorded.promise;
    assert.equal(log.status, 413);
    assert.equal(log.body, null);
    assert.equal(checks, 0);
  } finally {
    await service.shutdown();
    await sink.shutdown();
  }
});
