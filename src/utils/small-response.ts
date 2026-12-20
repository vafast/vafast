// Only track strings produced by Vafast. A user-supplied Content-Length
// does not guarantee that a stream can be buffered or read to completion.
const bodies =
  typeof process !== "undefined" &&
  process.versions?.node &&
  !process.versions.bun
    ? new WeakMap<Response, string>()
    : undefined;

export function stringResponse(
  body: string | undefined,
  init: ResponseInit,
): Response {
  const response = new Response(body, init);
  if (bodies && body && body.length <= 8192) bodies.set(response, body);
  return response;
}

export function smallBody(response: Response, body: ReadableStream): string | undefined {
  const value = bodies?.get(response);
  if (!bodies || value === undefined || response.bodyUsed || body.locked) return;
  bodies.delete(response);
  return value;
}
