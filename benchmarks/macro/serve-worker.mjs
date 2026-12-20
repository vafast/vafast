import { once } from "node:events";
import { pathToFileURL } from "node:url";
const { Server, defineRoutes, serve } = await import(
  process.argv[2] === "vafast" ? "vafast" : pathToFileURL(process.argv[2]).href
);
const dynamic = process.argv[3] === "dynamic";
const app = new Server(
  defineRoutes(
    dynamic
      ? [
          {
            method: "GET",
            path: "/api/items0/:id",
            handler: ({ params }) => ({ id: params.id }),
          },
        ]
      : [
          {
            method: "GET",
            path: "/json",
            handler: () => ({ message: "Hello, World!" }),
          },
        ],
  ),
);
if (dynamic) {
  for (const index of ["1", "2", "3", "4"])
    app.use(async (req, next) => {
      if (req.headers.get("x-bench-stop") === index)
        return new Response("blocked-" + index, { status: 403 });
      return next();
    });
}
const listener = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
if (!listener.server.listening) await once(listener.server, "listening");
console.log("READY", listener.server.address().port);
setInterval(() => console.log("RSS", process.memoryUsage().rss), 100).unref();
