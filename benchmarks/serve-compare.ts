/**
 * Bun.serve vs node:http 在 Bun 下的性能对比
 *
 * 仅测原始 API。Vafast 完整适配器对比见 macro/serve-regression.mjs。
 * 运行方式（必须使用 Bun）：
 * bun run benchmarks/serve-compare.ts
 *
 * 测试方式：
 * wrk -t4 -c100 -d10s http://127.0.0.1:4001/  # Bun.serve
 * wrk -t4 -c100 -d10s http://127.0.0.1:4002/  # node:http
 */

/// <reference types="bun-types" />

import { createServer } from "node:http";

const body = "Hello World";

// 1. Bun.serve（原生）
const bunServer = Bun.serve({
  port: 4001,
  hostname: "127.0.0.1",
  fetch: () => new Response(body),
});

console.log(`Bun.serve running on http://127.0.0.1:${bunServer.port}`);

// 2. node:http（兼容层）
const nodeServer = createServer((req, res) => {
  res.setHeader("content-type", "text/plain;charset=utf-8");
  res.end(body);
});

nodeServer.listen(4002, "127.0.0.1", () => {
  console.log("node:http running on http://127.0.0.1:4002");
});

console.log("\n测试命令：");
console.log("wrk -t4 -c100 -d10s http://127.0.0.1:4001/  # Bun.serve");
console.log("wrk -t4 -c100 -d10s http://127.0.0.1:4002/  # node:http");
console.log("\n按 Ctrl+C 退出");
