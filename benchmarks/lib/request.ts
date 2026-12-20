import assert from "node:assert/strict";
import { BenchSuite } from "./bench.ts";

export const request = (path: string, init?: RequestInit) =>
  new Request("http://localhost" + path, init);

export const post = (path: string, body: unknown) =>
  request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// Read and validate the probe outside the timer. POST requests need a fresh body.
export async function measure(
  suite: BenchSuite,
  name: string,
  dispatch: (req: Request) => Response | Promise<Response>,
  make: () => Request,
  expected: unknown,
  status = 200,
) {
  const probe = await dispatch(make());
  assert.equal(probe.status, status, name);
  if (typeof expected === "string")
    assert.equal(await probe.text(), expected, name);
  else if (expected !== undefined)
    assert.deepEqual(await probe.json(), expected, name);
  await suite.add({ name }, async () => {
    const res = await dispatch(make());
    if (res.status !== status)
      throw new Error(name + " returned " + res.status);
  });
}
