import {
  Server,
  defineRoutes,
  getApiSpec,
  getRouteRegistry,
  Type,
} from "vafast/web";

const app = new Server(
  defineRoutes([
    {
      method: "GET",
      path: "/items/:id",
      handler: ({ params, query, cookies }) => ({
        id: params.id,
        query,
        theme: cookies.theme,
      }),
    },
    {
      method: "POST",
      path: "/items/new",
      schema: {
        body: Type.Object({ email: Type.String({ format: "email" }) }),
      },
      handler: ({ body }) => body,
    },
    { method: "GET", path: "/spec", handler: getApiSpec },
    {
      method: "GET",
      path: "/context",
      handler: async ({ req }) => {
        await Promise.resolve();
        return { items: getRouteRegistry(req).has("GET", "/items/:id") };
      },
    },
    {
      method: "GET",
      path: "/events",
      sse: true,
      handler: async function* () {
        yield "hello";
      },
    },
  ]),
);
app.use(async (req, next) =>
  req.headers.get("x-stop") === "1"
    ? new Response("stopped", { status: 403 })
    : next(),
);
export default { fetch: app.fetch };
