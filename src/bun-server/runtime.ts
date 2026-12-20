// Keep Bun-only types out of the published Node declarations.
export type Listener = (
  request: Request,
  server: NativeServer,
) => Response | Promise<Response>;
export interface NativeServer {
  port: number;
  address?: import("node:net").AddressInfo;
  requestIP(req: Request): { address: string } | null;
  timeout(req: Request, seconds: number): void;
  stop(force?: boolean): Promise<void>;
  closeIdleConnections?(): void;
  ref(): void;
  unref(): void;
}
export interface Runtime {
  serve(options: {
    port: number;
    hostname: string;
    development: false;
    idleTimeout: number;
    maxRequestBodySize: number;
    fetch: Listener;
  }): NativeServer;
}
