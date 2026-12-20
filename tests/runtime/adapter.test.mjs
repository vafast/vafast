import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, get, request } from "node:http";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Server, defineRoutes, err, serve } from "vafast";

async function listen(handler, options = {}) {
  const service = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: handler,
    ...options,
  });
  if (!service.server.listening) await once(service.server, "listening");
  const url = "http://127.0.0.1:" + service.server.address().port;
  return { service, url };
}

test("global auth errors are JSON responses over HTTP", async () => {
  const app = new Server(
    defineRoutes([{ method: "GET", path: "/", handler: () => "ok" }]),
  );
  app.use(async () => {
    throw err.unauthorized("please sign in", 40101);
  });
  const { service, url } = await listen(app.fetch);
  try {
    const response = await fetch(url);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {
      code: 40101,
      message: "please sign in",
    });
  } finally {
    await service.stop();
  }
});

test(
  "concurrent shutdown calls wait for the same in-flight request",
  { timeout: 5000 },
  async () => {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    let completions = 0;
    const { service, url } = await listen(
      async () => {
        entered.resolve();
        await release.promise;
        return new Response("finished");
      },
      {
        gracefulShutdown: {
          signals: [],
          timeout: 2000,
          onShutdownComplete: () => completions++,
        },
      },
    );
    const result = fetch(url, { headers: { connection: "close" } })
      .then((res) => res.text())
      .catch((error) => error);
    await entered.promise;
    const first = service.shutdown();
    const second = service.shutdown();
    assert.equal(first, second);
    await delay(30);
    release.resolve();
    assert.equal(await result, "finished");
    await Promise.all([first, second]);
    assert.equal(completions, 1);
  },
);

test("SSE stops pulling when paused and runs cleanup on reader cancellation", async () => {
  let count = 0,
    cleaned = false;
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/",
        sse: true,
        handler: async function* () {
          try {
            while (count < 100) yield ++count;
          } finally {
            cleaned = true;
          }
        },
      },
    ]),
  );
  const response = await app.fetch(new Request("http://localhost/"));
  const reader = response.body.getReader();
  await reader.read();
  await delay(10);
  assert.ok(count <= 2, "produced " + count + " events after one read");
  await reader.cancel();
  assert.ok(cleaned);
});

test(
  "SSE disconnect aborts a pending upstream operation and frees the generator",
  { timeout: 5000 },
  async () => {
    const closed = Promise.withResolvers();
    const app = new Server(
      defineRoutes([
        {
          method: "GET",
          path: "/",
          sse: true,
          handler: async function* ({ req }) {
            try {
              const signal = req.signal;
              yield "ready";
              if (!signal.aborted) await once(signal, "abort");
            } finally {
              closed.resolve(req.signal.aborted);
            }
          },
        },
      ]),
    );
    const { service, url } = await listen(app.fetch, {
      gracefulShutdown: { signals: [], timeout: 300 },
    });
    try {
      const req = get(url, { agent: false });
      const [res] = await once(req, "response");
      await once(res, "data");
      res.destroy();
      const timer = new AbortController();
      try {
        assert.equal(
          await Promise.race([
            closed.promise,
            delay(1500, false, { signal: timer.signal }),
          ]),
          true,
        );
      } finally {
        timer.abort();
      }
    } finally {
      await service.shutdown();
    }
  },
);

test(
  "shutdown enforces its timeout for a blocked request",
  { timeout: 4000 },
  async () => {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const { service, url } = await listen(
      async () => {
        entered.resolve();
        await release.promise;
        return new Response("too late");
      },
      { gracefulShutdown: { signals: [], timeout: 80 } },
    );
    const result = get(url, { agent: false });
    const disconnected = new Promise((resolve) =>
      result.once("error", () => resolve("closed")),
    );
    try {
      await entered.promise;
      await service.shutdown();
      assert.equal(
        await Promise.race([disconnected, delay(300, "open")]),
        "closed",
      );
    } finally {
      release.resolve();
      result.destroy();
    }
  },
);

// 不发送 Content-Length，按块写入，覆盖实际 HTTP 适配器。
async function upload(url, chunks, contentType = "text/plain") {
  const req = request(url, {
    method: "POST",
    agent: false,
    headers: { "content-type": contentType, "transfer-encoding": "chunked" },
  });
  const response = once(req, "response");
  for (const chunk of chunks) req.write(chunk);
  req.end();
  const [res] = await response;
  let body = "";
  for await (const chunk of res) body += chunk;
  return { status: res.statusCode, body };
}

test("chunked uploads enforce cumulative bytes at the exact limit", async () => {
  let calls = 0;
  const app = new Server(
    defineRoutes([
      {
        method: "POST",
        path: "/",
        handler: ({ body, headers }) => {
          calls++;
          return { body, length: headers["content-length"] ?? null };
        },
      },
    ]),
  );
  const { service, url } = await listen(app.fetch, { bodyLimit: 6 });
  try {
    const ok = await upload(url, ["你", "好"]);
    assert.equal(ok.status, 200);
    assert.deepEqual(JSON.parse(ok.body), { body: "你好", length: null });
    for (const [parts, type] of [
      [["你", "好", "!"], "text/plain"],
      [['{"x":', "22}"], "application/json"],
      [["--X\r\n", "data\r\n--X--\r\n"], "multipart/form-data; boundary=X"],
    ]) {
      const result = await upload(url, parts, type);
      assert.equal(result.status, 413);
      assert.deepEqual(JSON.parse(result.body), {
        code: 413,
        message: "Payload Too Large",
        limit: 6,
      });
    }
    assert.equal(calls, 1);
  } finally {
    await service.stop();
  }
});

test("raw streams cannot turn a size error into a successful response", async () => {
  const { service, url } = await listen(
    async (req) => {
      try {
        const reader = req.body.getReader();
        while (!(await reader.read()).done) {}
      } catch {
        return new Response("caught");
      }
      return new Response("completed");
    },
    { bodyLimit: 4 },
  );
  try {
    assert.equal((await upload(url, ["abc", "def"])).status, 413);
  } finally {
    await service.stop();
  }
});

test("bodyLimit zero permits chunked bodies above the default limit", async () => {
  const { service, url } = await listen(
    async (req) => new Response(String((await req.arrayBuffer()).byteLength)),
    { bodyLimit: 0 },
  );
  try {
    const chunks = ["x".repeat(524288), "y".repeat(524289)];
    assert.deepEqual(await upload(url, chunks), {
      status: 200,
      body: "1048577",
    });
  } finally {
    await service.stop();
  }
});

test(
  "504 cancels a pending operation through request.signal",
  { timeout: 5000 },
  async () => {
    let reason;
    const { service, url } = await listen(
      async (req) => {
        const signal = req.signal;
        if (!signal.aborted) await once(signal, "abort");
        reason = signal.reason?.name;
        return new Response("late");
      },
      {
        timeout: {
          requestTimeout: 60,
          timeoutResponse: { code: 50401, message: "expired" },
        },
      },
    );
    try {
      const res = await fetch(url);
      assert.equal(res.status, 504);
      assert.deepEqual(await res.json(), { code: 50401, message: "expired" });
      assert.equal(reason, "TimeoutError");
    } finally {
      await service.stop();
    }
  },
);

test(
  "default 1 MiB and configured 16 MiB limits apply to multi-chunk uploads",
  { timeout: 10000 },
  async () => {
    const mib = 1024 * 1024;
    const part = "x".repeat(mib / 2);
    for (const size of [1, 16]) {
      const { service, url } = await listen(
        async (req) =>
          new Response(String((await req.arrayBuffer()).byteLength)),
        size === 1 ? {} : { bodyLimit: size * mib },
      );
      try {
        const parts = Array(size * 2).fill(part);
        assert.deepEqual(await upload(url, parts), {
          status: 200,
          body: String(size * mib),
        });
        const result = await upload(url, [...parts, "!"]);
        assert.equal(result.status, 413);
        assert.equal(JSON.parse(result.body).limit, size * mib);
      } finally {
        await service.stop();
      }
    }
  },
);

test(
  "timeout still closes an upstream fetch after garbage collection",
  { timeout: 5000 },
  async () => {
    const closed = Promise.withResolvers();
    const upstream = createServer((_req, res) => {
      res.once("close", () => closed.resolve(true));
      // 触发回收时代理已返回 fetch 的 Promise，不额外保留 Request 或信号。
      if (globalThis.Bun) globalThis.Bun.gc(true);
      else globalThis.gc?.();
    });
    upstream.listen(0, "127.0.0.1");
    if (!upstream.listening) await once(upstream, "listening");
    const target = "http://127.0.0.1:" + upstream.address().port;
    const { service, url } = await listen(
      (req) => fetch(target, { signal: req.signal }),
      { timeout: { requestTimeout: 350 } },
    );
    const timer = new AbortController();
    try {
      const response = await fetch(url);
      assert.equal(response.status, 504);
      await response.text();
      assert.equal(
        await Promise.race([
          closed.promise,
          delay(2000, false, { signal: timer.signal }),
        ]),
        true,
      );
    } finally {
      timer.abort();
      upstream.closeAllConnections();
      upstream.close();
      await service.stop();
    }
  },
);

test("raw segments, path priority, live route changes and middleware over HTTP", async () => {
  const app = new Server(
    defineRoutes([
      { method: "GET", path: "/items/:id", handler: ({ params }) => params.id },
      { method: "GET", path: "/ping", handler: () => "pong" },
      { method: "GET", path: "/tasks/:id", handler: ({ params }) => params.id },
      { method: "POST", path: "/tasks/add", handler: () => "post" },
      {
        method: "GET",
        path: "/files/*rest",
        handler: ({ params }) => params.rest,
      },
    ]),
  );
  const { service, url } = await listen(app.fetch);
  try {
    for (const [path, expected] of [
      ["/items/42?q=x", "42"],
      ["/items/%2F", "%2F"],
      ["/items//abc/", "abc"],
      ["/ping", "pong"],
      ["/files/a/b", "a/b"],
      ["/tasks/123", "123"],
    ]) {
      const r = await fetch(url + path);
      assert.equal(r.status, 200, path);
      assert.equal(await r.text(), expected, path);
    }
    const head = await fetch(url + "/ping", { method: "HEAD" });
    assert.equal(head.status, 405);
    assert.equal(head.headers.get("allow"), "GET");
    app.addRoutes(
      defineRoutes([
        { method: "POST", path: "/items/add", handler: () => "post" },
        { method: "GET", path: "/ping", handler: () => "updated" },
      ]),
    );
    for (const path of ["/items/add", "/tasks/add"]) {
      for (const [method, expected] of [
        ["GET", 405],
        ["OPTIONS", 204],
      ]) {
        const r = await fetch(url + path, { method });
        assert.equal(r.status, expected);
        assert.equal(r.headers.get("allow"), "POST");
        await r.text();
      }
    }
    assert.equal(await (await fetch(url + "/ping")).text(), "updated");
    app.use(async () => new Response("guard", { status: 403 }));
    assert.equal((await fetch(url + "/items/1")).status, 403);
  } finally {
    await service.stop();
  }
});

test("the listener respects fetch wrappers and IP trust boundaries", async () => {
  const app = new Server(
    defineRoutes([
      {
        method: "GET",
        path: "/",
        handler: ({ req }) => ({ ip: req.ip, ips: req.ips }),
      },
    ]),
  );
  for (const trustProxy of [false, true, "127.0.0.0/8", ["10.0.0.0/8"]]) {
    let calls = 0;
    const { service, url } = await listen(
      (req) => {
        calls++;
        return app.fetch(req);
      },
      { trustProxy },
    );
    try {
      const r = await fetch(url, {
        headers: { "X-Forwarded-For": "1.2.3.4, 10.0.0.1" },
      });
      const ips =
        trustProxy === true || typeof trustProxy === "string"
          ? ["1.2.3.4", "10.0.0.1"]
          : ["127.0.0.1"];
      assert.deepEqual(await r.json(), { ip: ips[0], ips });
      assert.equal(calls, 1);
    } finally {
      await service.stop();
    }
  }
});

test("known-length limit is checked before fetch and counts UTF-8 bytes", async () => {
  let calls = 0;
  const { service, url } = await listen(
    async (req) => {
      calls++;
      return new Response(await req.text());
    },
    { bodyLimit: 3 },
  );
  try {
    assert.equal(
      await (await fetch(url, { method: "POST", body: "好" })).text(),
      "好",
    );
    const r = await fetch(url, { method: "POST", body: "好!" });
    assert.equal(r.status, 413);
    assert.deepEqual(await r.json(), {
      code: 413,
      message: "Payload Too Large",
      limit: 3,
    });
    assert.equal(calls, 1);
  } finally {
    await service.stop();
  }
});

test(
  "late chunks cannot delay 413 when the handler catches a failed read",
  { timeout: 4000 },
  async () => {
    const release = Promise.withResolvers();
    const { service, url } = await listen(
      async (req) => {
        try {
          await req.text();
        } catch {
          await release.promise;
        }
        return new Response("not allowed");
      },
      { bodyLimit: 3, timeout: { requestTimeout: 600 } },
    );
    try {
      const r = await upload(url, ["a", "bcd"]);
      assert.equal(r.status, 413);
      assert.equal(JSON.parse(r.body).limit, 3);
    } finally {
      release.resolve();
      await service.stop();
    }
  },
);

test("GET empty body helpers, timeout stream disposal and custom errors", async () => {
  const cancelled = Promise.withResolvers();
  const { service, url } = await listen(
    async (req) => {
      const path = new URL(req.url).pathname;
      if (path === "/fail") throw new Error("bad");
      if (path === "/late") {
        await delay(150);
        return new Response(
          new ReadableStream({
            cancel() {
              cancelled.resolve(true);
            },
          }),
        );
      }
      assert.equal(await req.json(), null);
      assert.deepEqual([...(await req.formData())], []);
      return new Response("ok");
    },
    {
      timeout: { requestTimeout: 70 },
      onError: (err) => new Response(err.message, { status: 409 }),
    },
  );
  try {
    assert.equal(await (await fetch(url)).text(), "ok");
    const failed = await fetch(url + "/fail");
    assert.equal(failed.status, 409);
    assert.equal(await failed.text(), "bad");
    const late = await fetch(url + "/late");
    assert.equal(late.status, 504);
    await late.text();
    assert.equal(
      await Promise.race([cancelled.promise, delay(1000, false)]),
      true,
    );
  } finally {
    await service.stop();
  }
});

test("small bodies preserve final headers, cloned responses, cookies and streams", async () => {
  const { json } = await import("vafast");
  let copy;
  const { service, url } = await listen((req) => {
    if (req.url.endsWith("/stream"))
      return new Response(
        new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(new TextEncoder().encode("stream"));
            ctrl.close();
          },
        }),
        { headers: { "content-length": "6" } },
      );
    const r = json({ value: "你好" }, 201);
    r.headers.append("set-cookie", "first=1; Path=/");
    r.headers.append("set-cookie", "second=2; Path=/");
    r.headers.set("x-final", "yes");
    copy = r.clone();
    return r;
  });
  try {
    const r = await fetch(url);
    assert.equal(r.status, 201);
    assert.deepEqual(r.headers.getSetCookie(), [
      "first=1; Path=/",
      "second=2; Path=/",
    ]);
    assert.equal(r.headers.get("x-final"), "yes");
    assert.deepEqual(await r.json(), { value: "你好" });
    assert.deepEqual(await copy.json(), { value: "你好" });
    assert.equal(await (await fetch(url + "/stream")).text(), "stream");
  } finally {
    await service.stop();
  }
});

test(
  "WebSocket upgrades work when attached immediately or after startup",
  { timeout: 5000 },
  async () => {
    const { connect } = await import("node:net");
    for (const late of [false, true]) {
      let starts = 0;
      const service = serve(
        { port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") },
        () => starts++,
      );
      const server = service.server;
      if (!server.listening) await once(server, "listening");
      const port = server.address().port;
      const target = "http://127.0.0.1:" + port;
      if (late) assert.equal(await (await fetch(target)).text(), "ok");
      server.on("upgrade", (req, socket) => {
        assert.equal(req.url, "/voice");
        socket.end(
          "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
        );
      });
      const sock = connect(port, "127.0.0.1");
      try {
        sock.write(
          "GET /voice HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
        );
        const [bytes] = await once(sock, "data");
        assert.match(bytes.toString(), /^HTTP\/1.1 101 /);
        assert.equal(await (await fetch(target)).text(), "ok");
        assert.equal(server.address().port, port);
        assert.equal(starts, 1);
      } finally {
        sock.destroy();
        await service.stop();
      }
    }
  },
);

test("Node socket timeout settings remain effective on both runtimes", async () => {
  const { service, url } = await listen(() => new Response("ok"), {
    timeout: { headersTimeout: 3210, keepAliveTimeout: 4321 },
  });
  try {
    assert.equal(service.server.headersTimeout, 3210);
    assert.equal(service.server.keepAliveTimeout, 4321);
    assert.equal(await (await fetch(url)).text(), "ok");
  } finally {
    await service.stop();
  }
});

test("closing current connections keeps the port open for future requests", async () => {
  const { service, url } = await listen(() => new Response("alive"));
  try {
    const port = service.server.address().port;
    assert.equal(service.port, port);
    service.server.closeAllConnections();
    assert.equal(service.server.address().port, port);
    assert.equal(await (await fetch(url)).text(), "alive");
  } finally {
    await service.stop();
  }
});

test("monitor mutations also replace static GETs on the original listener", async () => {
  const { withMonitoring } = await import("vafast/monitoring");
  const make = (value, middleware) =>
    defineRoutes([
      { method: "GET", path: "/stable", middleware, handler: () => value },
    ]);
  for (const bulk of [false, true]) {
    const app = new Server(make("old"));
    const monitored = withMonitoring(app, { console: false });
    const { service, url } = await listen(app.fetch);
    try {
      const request = () => fetch(url + "/stable");
      assert.equal(await (await request()).text(), "old");
      const replacements = make("new", [
        () => new Response("locked", { status: 403 }),
      ]);
      if (bulk) monitored.addRoutes(replacements);
      else monitored.addRoute(replacements[0]);
      const result = await request();
      assert.equal(result.status, 403);
      assert.equal(await result.text(), "locked");
    } finally {
      await service.stop();
    }
  }
});

test(
  "shutdown closes the listener even if cleanup rejects or stalls",
  { timeout: 3000 },
  async () => {
    for (const fails of [true, false]) {
      let completed = 0;
      const { service } = await listen(() => new Response("ok"), {
        gracefulShutdown: {
          signals: [],
          timeout: 100,
          onShutdown: async () => {
            if (fails) throw Error("cleanup failed");
            await new Promise(() => {});
          },
          onShutdownComplete: () => {
            completed++;
          },
        },
      });
      try {
        const closing = service.shutdown();
        assert.equal(service.shutdown(), closing);
        if (fails) await assert.rejects(closing, /cleanup failed/);
        else await closing;
        assert.equal(service.server.listening, false);
        assert.equal(completed, 1);
      } finally {
        if (service.server.listening) await service.stop();
      }
    }
  },
);

test("late upgrade listener does not repeat the listening event", async () => {
  let count = 0;
  const service = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response("ok"),
  });
  service.server.on("listening", () => count++);
  await once(service.server, "listening");
  try {
    const port = service.port;
    service.server.on("upgrade", (_req, socket) => socket.destroy());
    await delay(30);
    assert.equal(await (await fetch("http://127.0.0.1:" + port)).text(), "ok");
    assert.equal(count, 1);
  } finally {
    await service.shutdown();
  }
});

test(
  "an interrupted upload aborts the handler and rejects the incomplete body",
  { timeout: 5000 },
  async () => {
    const { connect } = await import("node:net");
    for (const header of [
      "Content-Length: 1024",
      "Transfer-Encoding: chunked",
    ]) {
      const reading = Promise.withResolvers();
      const { service } = await listen(
        async (req) => {
          const aborted = once(req.signal, "abort");
          const body = req.arrayBuffer();
          reading.resolve({ aborted, body });
          return new Response(await body);
        },
        { gracefulShutdown: { signals: [], timeout: 300 } },
      );
      const client = connect(service.port, "127.0.0.1");
      try {
        await once(client, "connect");
        const data = header.startsWith("Content") ? "abc" : "3\r\nabc\r\n";
        client.write(
          "POST / HTTP/1.1\r\nHost: localhost\r\n" + header + "\r\n\r\n" + data,
        );
        const { aborted, body } = await reading.promise;
        client.destroy();
        await Promise.all([aborted, assert.rejects(body)]);
      } finally {
        client.destroy();
        await service.shutdown();
      }
    }
  },
);

test(
  "a slow binary download preserves every byte and disconnect cancels the source",
  { timeout: 10000 },
  async () => {
    const chunkSize = 64 * 1024;
    const chunks = 256;
    const cancelled = Promise.withResolvers();
    const { service, url } = await listen(
      (req) => {
        let index = 0;
        const early = req.url.endsWith("/early");
        return new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(chunkSize).fill(index++));
              // Bound production even if the runtime buffers the entire response.
              if (index === chunks) {
                if (early) return cancelled.promise;
                controller.close();
              }
            },
            cancel() {
              cancelled.resolve();
            },
          }),
        );
      },
      { gracefulShutdown: { signals: [], timeout: 300 } },
    );
    try {
      const res = await fetch(url);
      assert.equal(res.status, 200);
      const reader = res.body.getReader();
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!received) await delay(30);
        // Network reads may split a chunk or combine adjacent chunks.
        assert.ok(
          value.every(
            (byte, i) => byte === Math.floor((received + i) / chunkSize),
          ),
        );
        received += value.length;
      }
      assert.equal(received, chunks * chunkSize);
      const [partial] = await once(
        get(url + "/early", { agent: false }),
        "response",
      );
      await once(partial, "data");
      partial.destroy();
      await cancelled.promise;
    } finally {
      await service.shutdown();
    }
  },
);

test("a rejected cloned stream also aborts the request without a timeout", async () => {
  const done = Promise.withResolvers();
  const { service, url } = await listen(async (req) => {
    try {
      await req.clone().text();
    } catch (error) {
      done.resolve([error.status, req.signal.aborted, req.signal.reason?.status]);
    } finally {
      done.resolve([]);
    }
    return new Response("late");
  }, { bodyLimit: 4 });
  try {
    assert.equal((await upload(url, ["abc", "def"])).status, 413);
    assert.deepEqual(await done.promise, [413, true, 413]);
  } finally {
    await service.shutdown();
  }
});

test("declared over-limit uploads receive the rejection while still sending", async () => {
  let calls = 0;
  const { service, url } = await listen(() => {
    calls++;
    return new Response("unexpected");
  });
  try {
    const body = "x".repeat(1024 * 1024 + 1);
    for (let i = 0; i < 5; i++) {
      const res = await fetch(url, { method: "POST", body });
      assert.equal(res.status, 413);
      assert.equal((await res.json()).limit, 1024 * 1024);
    }
    assert.equal(calls, 0);
  } finally {
    await service.shutdown();
  }
});
