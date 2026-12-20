import { serve as serveNode } from "./node-server/serve";
import { serve as serveBun } from "./bun-server/serve";
import type { Runtime } from "./bun-server/runtime";

export { createAdaptorServer } from "./node-server/serve";
export type {
  ServeOptions,
  ServeResult,
  FetchHandler,
  GracefulShutdownOptions,
  RequestTimeoutOptions,
  TrustProxyOption,
} from "./node-server/serve";

// Only the default entry needs detection. Resolve once for legacy loaders.
const bun = (globalThis as { Bun?: Runtime }).Bun;
export const serve: typeof serveNode =
  bun?.serve && process.versions.bun ? serveBun : serveNode;
