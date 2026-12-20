// Web-standard HTTP surface. Hosting, connection policy, and SSR belong to
// the runtime. Importing a Worker must not start a listener.
export { Server } from "../server/server";
export * from "../middleware";
export * from "../router";
export * from "../defineRoute";
export type { Method, Handler, Middleware, ResponseBody } from "../types";
export {
  parseBody,
  parseQuery,
  parseQueryFast,
  parseHeaders,
  getHeader,
  parseCookies,
  parseCookiesFast,
  getCookie,
} from "../utils/parsers";
export {
  json,
  text,
  html,
  redirect,
  empty,
  stream,
  err,
} from "../utils/response";
export { goAwait } from "../utils/go-await";
export { base64urlEncode, base64urlDecode } from "../utils/base64url";
export * from "../utils/validators/validators";
export * from "../utils/validators/validation-errors";
export {
  registerFormats,
  registerFormat,
  hasFormat,
  Patterns,
} from "../utils/formats";
export type { SSEEvent } from "../utils/sse";
export {
  RouteRegistry,
  createRouteRegistry,
  getRouteRegistry,
  type RouteMeta,
} from "../utils/route-registry";
export { getApiSpec, generateAITools, type ApiSpec } from "../utils/contract";
export { FormatRegistry, Kind } from "@sinclair/typebox";
export { Value } from "@sinclair/typebox/value";

import { registerFormats } from "../utils/formats";
registerFormats();
