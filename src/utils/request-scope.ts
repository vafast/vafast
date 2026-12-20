import { AsyncLocalStorage } from "node:async_hooks";
import type { RouteRegistry } from "./route-registry";

export interface RequestScope {
  getStore(): RouteRegistry | undefined;
  run<T, Args extends unknown[]>(
    registry: RouteRegistry,
    dispatch: (...args: Args) => T,
    ...args: Args
  ): T;
}

export const requestRegistry: RequestScope =
  new AsyncLocalStorage<RouteRegistry>();
let globalRegistry: RouteRegistry | undefined;

export function setGlobalRegistry(registry: RouteRegistry) {
  globalRegistry = registry;
}

export function resolveRegistry() {
  return requestRegistry.getStore() ?? globalRegistry;
}
