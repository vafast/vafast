// Bundle with the web conditions. No nodejs_compat or network access required.
import { Server, defineRoutes } from "vafast";
import { authenticateJwt, createAuthClient } from "@vafast/auth-middleware";
import { permission, createLocalsResolver, getAllPermissionDefinitions } from "@vafast/permission";
import { cors } from "@vafast/cors";
import { requestId } from "@vafast/request-id";
import { requestLogger } from "@vafast/request-logger";
import { createLogger } from "@vafast/logger";
import { rateLimit } from "@vafast/rate-limit";
import { webhook, getAllWebhookEvents, generateSignature } from "@vafast/webhook";

export default {
  async fetch(request, env, ctx) {
    const events = [], tasks = [];
    const waitUntil = (task) => { tasks.push(task); ctx?.waitUntil(task); };
    createAuthClient({ baseUrl: "https://unused.invalid" });
    const logger = createLogger({ pinoOptions: { enabled: false } });
    const auth = authenticateJwt({ async verifyJwt(id) { return { data: { id, serviceAccess: { granted: true } } }; } });
    const authorize = permission({
      resolve: createLocalsResolver({ mapLocals: ({ userInfo }) => ({ grants: [userInfo.id] }) }),
    });
    function make(key) {
      const app = new Server(defineRoutes([{
        method: "GET", path: "/items/:id", permission: key, log: false,
        webhook: { eventKey: key }, middleware: [auth, authorize],
        handler: async ({ req, requestId, params }) => {
          await Promise.resolve();
          return { result: [getAllPermissionDefinitions("", req)[0].key, getAllWebhookEvents("", req)[0].eventKey, requestId, params.id] };
        },
      }]));
      app.use(cors());
      app.use(requestId());
      app.use(rateLimit({ max: 10, generator: () => key }));
      app.use(requestLogger({ url: "https://unused.invalid", service: "test", stdout: { enabled: false }, waitUntil }));
      app.use(webhook({ logger, waitUntil, storage: {
        async findSubscriptions(_, event) { events.push(event); return []; },
      }}));
      return app;
    }
    const a = make("items.a"), b = make("items.b");
    const send = (app, id) => app.fetch(new Request(new URL("/items/42", request.url), {
      headers: { "x-request-id": "trace", authorization: "Bearer " + id, origin: "https://client.test" },
    }));
    const [ok, other, denied] = await Promise.all([send(a,"items.a"), send(b,"items.b"), send(a,"items.b")]);
    await Promise.all(tasks);
    return Response.json([(await ok.json()).result, (await other.json()).result, denied.status, events.sort(), tasks.length,
      ok.headers.get("access-control-allow-origin"), generateSignature("你好","key")]);
  },
};
