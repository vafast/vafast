import { Server, defineRoute, defineRoutes, getApiSpec, Type } from "vafast";

const routes = defineRoutes([
  defineRoute({ method: "GET", path: "/api-spec", handler: getApiSpec }),
  defineRoute({
    method: "GET",
    path: "/items/:id",
    schema: { params: Type.Object({ id: Type.String() }) },
    handler: ({ params }) => params.id.toUpperCase(),
  }),
]);
new Server(routes);
getApiSpec([]);
getApiSpec(routes);
getApiSpec();

import { defineMiddleware } from "vafast";
import { withMonitoring } from "vafast/monitoring";

const auth = defineMiddleware<{ id: string; query: string }>(
  async (_req, next) => next({ id: "abc", query: "middleware" }),
);
const scoped = new Server(
  defineRoutes([
    defineRoute({
      method: "GET",
      path: "/pages",
      middleware: [auth],
      schema: {
        query: Type.Object({ page: Type.Integer() }),
        coerceQuery: true,
      },
      handler: ({ id, query, locals }) => ({
        id: id.toUpperCase(),
        page: query.page.toFixed(),
        tag: locals.query.toUpperCase(),
      }),
    }),
  ]),
);
scoped.getApiSpec();
withMonitoring(scoped, { maxPaths: 5, groupByRoute: true }).getPathStats(
  "/pages",
);

// Both runtimes use the same public Node-compatible handle. Type-check only.
import { serve, type ServeOptions, type ServeResult } from "vafast";
import type { Server as HttpServer } from "node:http";

function startService(options: ServeOptions): ServeResult {
  const listener = serve(options, () => console.log(listener.port));
  const http: HttpServer = listener.server;
  http.on("upgrade", (_request, socket) => socket.destroy());
  return listener;
}
void startService;

// Root and /mod stay interchangeable with NodeNext and bundler resolution.
import * as mod from "vafast/mod";
import { serve as serveNode } from "vafast/node-server";
const alias: typeof import("vafast") = mod;
const direct: typeof serve = serveNode;
const sameServer: mod.Server = scoped;
void [alias, direct, sameServer];
