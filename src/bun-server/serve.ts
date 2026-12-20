import { isIPv6 } from "node:net";
import {
  createAdaptorServer,
  manageServer,
  serve as serveNode,
  type ServeResult,
  type ServeOptions,
} from "../node-server/serve";
import { adapt } from "./request";
import type { Runtime, NativeServer } from "./runtime";

declare const Bun: Runtime;

export function serve(
  options: ServeOptions,
  callback?: () => void,
): ServeResult {
  // Bun idleTimeout cannot express Node's separate header/keep-alive deadlines.
  if (
    options.timeout?.headersTimeout !== undefined ||
    options.timeout?.keepAliveTimeout !== undefined
  )
    return serveNode(options, callback);

  const {
    port = 3000,
    hostname = "0.0.0.0",
    fetch,
    bodyLimit,
    trustProxy,
    timeout,
    onError,
  } = options;
  let native: NativeServer;
  try {
    native = Bun.serve({
      hostname,
      port,
      development: false,
      // Limit idle connections before dispatch. Active handlers opt out.
      idleTimeout: 60,
      // Bun's size error has an empty body. Enforce Vafast's JSON 413 in adapt().
      maxRequestBodySize: Number.MAX_SAFE_INTEGER,
      fetch: adapt(options, fetch),
    });
  } catch (error) {
    // Node listeners expect an asynchronous error on a failed bind.
    if ((error as NodeJS.ErrnoException)?.code !== "EADDRINUSE") throw error;
    return serveNode(options, callback);
  }
  const address = native.address ?? {
    address: hostname,
    family: isIPv6(hostname) ? "IPv6" : "IPv4",
    port: native.port,
  };

  // Keep the public http.Server and its event API. No second socket is opened
  // for normal HTTP. Node upgrade handlers require real IncomingMessage/socket
  // objects, even when attached after an asynchronous import.
  const server = createAdaptorServer(
    fetch,
    onError,
    timeout,
    bodyLimit,
    trustProxy,
  );
  let closing: Promise<void> | undefined;
  let handedOff = false;
  let announced = false;
  const result = manageServer(
    server,
    native.port,
    hostname,
    options.gracefulShutdown,
    () => {
      void native.stop(true);
    },
  );
  const methods = {
    address: () => (closing ? null : address),
    ref() {
      native.ref();
      return server;
    },
    unref() {
      native.unref();
      return server;
    },
    closeIdleConnections() {
      native.closeIdleConnections?.();
    },
    closeAllConnections() {
      if (closing) void native.stop(true);
      else handOff(true);
    },
    close(done?: (error?: Error) => void) {
      closing ??= native.stop(false).then(() => {
        server.emit("close");
      });
      if (done) void closing.then(() => done(), done);
      return server;
    },
  };
  Object.assign(server, methods);
  Object.defineProperty(server, "listening", {
    configurable: true,
    get: () => !closing,
  });

  function onListener(event: string | symbol) {
    if (
      closing ||
      typeof event !== "string" ||
      ![
        "upgrade",
        "connect",
        "request",
        "connection",
        "checkContinue",
        "checkExpectation",
        "clientError",
      ].includes(event)
    )
      return;
    handOff(false);
  }
  function handOff(force: boolean) {
    server.off("newListener", onListener);
    handedOff = true;
    for (const key of [...Object.keys(methods), "listening"])
      Reflect.deleteProperty(server, key);
    // stop(false) releases the listening socket synchronously on Bun. Finish
    // any pending native requests while node:http accepts the next connection.
    const draining = native.stop(force);
    const close = server.close.bind(server);
    server.close = (done) =>
      close((err) => {
        void draining.then(() => done?.(err));
      });
    if (announced) {
      // A late upgrade handler changes transport on the same public port.
      // Consume only this internal rebind's announcement.
      const emit = server.emit;
      server.emit = function (event: string | symbol, ...args: unknown[]) {
        if (event === "listening" || event === "error") server.emit = emit;
        return (
          event === "listening" || Reflect.apply(emit, server, [event, ...args])
        );
      };
    }
    server.listen(address.port, hostname);
  }
  server.on("newListener", onListener);
  if (callback) server.once("listening", callback);
  queueMicrotask(() => {
    if (!handedOff && !closing) {
      announced = true;
      server.emit("listening");
    }
  });
  return result;
}
