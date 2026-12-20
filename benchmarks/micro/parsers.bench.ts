import assert from "node:assert/strict";
import { BenchSuite } from "../lib/bench.ts";
import {
  getCookie,
  parseCookies,
  parseCookiesFast,
  parseQuery,
  parseQueryFast,
} from "vafast";

const request = new Request(
  "http://localhost/test?name=john&age=30&city=beijing&active=true",
  {
    headers: {
      Cookie: "session=abc123; user=john; token=xyz789; lang=zh-CN; theme=dark",
    },
  },
);
const suite = new BenchSuite("请求解析器");
function measure(name: string, read: () => unknown, expected: string) {
  let value: unknown;
  suite.addSync({ name }, () => {
    value = read();
  });
  assert.equal(value, expected);
}
measure("parseQuery", () => parseQuery(request).city, "beijing");
measure("parseQueryFast", () => parseQueryFast(request).city, "beijing");
measure("parseCookies", () => parseCookies(request).token, "xyz789");
measure("parseCookiesFast", () => parseCookiesFast(request).token, "xyz789");
measure("getCookie", () => getCookie(request, "token"), "xyz789");
suite.print();
