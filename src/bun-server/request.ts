import { VafastError } from "../middleware";
import { parseClientIp } from "../utils/client-ip";
import { DEFAULT_BODY_LIMIT } from "../utils/body-limit";
import type { ServeOptions, FetchHandler } from "../node-server/serve";
import type { Listener } from "./runtime";

const emptyJson = () => Promise.resolve(null);
const emptyForm = () => Promise.resolve(new FormData());

/** Content-Length is checked before dispatch. Count unknown-length uploads as
 * consumed, including multipart boundaries and readers using clone() or body. */
function countedRequest(
  req: Request,
  limit: number,
  exceeded: (reason: Error) => void,
) {
  const reader = req.body!.getReader();
  let total = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { value, done } = await reader.read();
        if (done) return controller.close();
        total += value.byteLength;
        if (total <= limit) return controller.enqueue(value);
        const error = new VafastError("Payload Too Large", {
          status: 413,
          expose: true,
        });
        exceeded(error);
        controller.error(error);
        await reader.cancel().catch(() => {});
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Request(req.url, {
    method: req.method,
    headers: req.headers,
    body,
    signal: req.signal,
  });
}

export function adapt(options: ServeOptions, fetch: FetchHandler): Listener {
  const {
    trustProxy,
    onError,
    bodyLimit = DEFAULT_BODY_LIMIT,
    timeout,
  } = options;
  const ms = timeout?.requestTimeout ?? 0;
  const tooLarge = () =>
    Response.json(
      { code: 413, message: "Payload Too Large", limit: bodyLimit },
      { status: 413 },
    );
  async function failed(error: unknown): Promise<Response> {
    if (onError) {
      try {
        return await onError(
          error instanceof Error ? error : new Error(String(error)),
        );
      } catch {
        /* use generic 500 */
      }
    }
    return new Response("Internal Server Error", {
      status: 500,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return (incoming, server) => {
    try {
      const length = incoming.headers.get("content-length");
      if (bodyLimit > 0 && length !== null && Number(length) > bodyLimit) {
        // Bun can retain a keep-alive socket while its rejected body is still arriving.
        const response = tooLarge();
        response.headers.set("Connection", "close");
        return response;
      }
      // No implicit deadline on long handlers or streaming responses.
      server.timeout(incoming, 0);
      const peer = server.requestIP(incoming)?.address ?? "";
      const empty = incoming.method === "GET" || incoming.method === "HEAD";
      const count =
        !empty && bodyLimit > 0 && length === null && incoming.body !== null;
      if (count || ms > 0) return guarded(incoming, peer, count);
      decorate(incoming, peer);
      const result = fetch(incoming);
      return result instanceof Response ? result : result.catch(failed);
    } catch (error) {
      return failed(error);
    }
  };

  function decorate(request: Request, peer: string) {
    const req = request as Request & { ip: string; ips: string[] };
    if (trustProxy) {
      const client = parseClientIp(peer, req.headers, trustProxy);
      req.ip = client.ip;
      req.ips = client.ips;
    } else {
      req.ip = peer;
      req.ips = [peer];
    }
    if (req.method === "GET" || req.method === "HEAD") {
      req.json = emptyJson;
      req.formData = emptyForm;
    }
  }

  // Resolve the HTTP response immediately even if the user catches a read
  // error or never settles. A late stream must be cancelled, not sent twice.
  async function guarded(incoming: Request, peer: string, count: boolean) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancellation = new AbortController();
    const interrupted = Promise.withResolvers<Response>();
    function interrupt(response: Response, error: Error) {
      if (cancellation.signal.aborted) return;
      interrupted.resolve(response);
      cancellation.abort(error);
    }
    try {
      const req = count
        ? countedRequest(incoming, bodyLimit, (error) =>
            interrupt(tooLarge(), error),
          )
        : incoming;
      decorate(req, peer);
      const signal = AbortSignal.any([incoming.signal, cancellation.signal]);
      Object.defineProperty(req, "signal", { value: signal });
      if (ms > 0) {
        timer = setTimeout(
          () =>
            interrupt(
              Response.json(
                timeout?.timeoutResponse ?? {
                  code: 504,
                  message: "Request timeout",
                },
                { status: 504 },
              ),
              new DOMException("Request timeout", "TimeoutError"),
            ),
          ms,
        );
      }
      const result = Promise.resolve(fetch(req)).then((response) => {
        if (cancellation.signal.aborted)
          void response.body?.cancel().catch(() => {});
        return response;
      });
      return await Promise.race([interrupted.promise, result]);
    } catch (error) {
      if (cancellation.signal.aborted) return interrupted.promise;
      return failed(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
