import type { RouteRegistry } from "../utils/route-registry";
import type { RequestScope } from "../utils/request-scope";

// Explicit request ownership is shared with Node/Bun. Web hosts have no
// standard ambient request scope or process-wide default application.
export const requestRegistry: RequestScope = {
  run(_registry, dispatch, ...args) {
    return dispatch(...args);
  },
  getStore() {
    return undefined;
  },
};

export function setGlobalRegistry(_registry: RouteRegistry) {}

export function resolveRegistry() {
  return undefined;
}
