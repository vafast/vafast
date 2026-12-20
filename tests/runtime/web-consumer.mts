import * as root from "vafast";
import * as mod from "vafast/mod";
import * as web from "vafast/web";

const runtime: typeof web = root;
const same: typeof root = mod;
const app = new runtime.Server(
  same.defineRoutes([
    web.defineRoute({
      method: "POST",
      path: "/items",
      schema: { body: web.Type.Object({ name: web.Type.String() }) },
      handler: ({ body }) => ({ name: body.name.toUpperCase() }),
    }),
  ]),
);
const fetch: (request: Request) => Promise<Response> = app.fetch;
export default { fetch };

// @ts-expect-error The host owns the HTTP listener on web targets.
root.serve;
// @ts-expect-error The alias must resolve the same web declarations.
mod.serve;
