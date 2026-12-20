# Vafast 基准测试

[Node 固定 JSON 后续排查](results/2026-12-20/node-json/README.md) 记录统一依赖后的对照、请求对象分配和最终 HTTP 数据。

[架构修订复测](results/2026-12-20/review/README.md) 包含逐项开关对照、交叉复测和最终工作树对比。

[2026-12-20 测试记录和逐轮数据](results/2026-12-20/README.md) 包含本地未发布构建、跨框架 HTTP、并行计算、内存和业务兼容性检查。单进程跨框架压测由 [vafast-benchmarks](https://github.com/vafast/vafast-benchmarks) 维护。两个仓库的变更均需取对应版本才能复跑。

## 快速检查

建议使用 Node 22.18+、Bun 1.5 和 npm。HTTP 回归还需要 PATH 中的 wrk。

```sh
npm ci
npm run build
npm run bench:check
```

快速检查会编译基准代码，并在 Node 和 Bun 各执行一遍全部进程内场景。只验证功能，忽略计时结果。HTTP 驱动另行运行。框架正确性检查见 [tests](../tests/README.md)。

## 进程内测量

```sh
npm run bench
npm run bench:bun
```

每个文件在独立进程运行。默认预热 1,000 次，正式运行 10 轮，输出每轮操作速率和平均耗时的中位数。计时前检查状态码和预期响应。请求体每次重新构造。

| 文件 | 范围 |
|---|---|
| [router](micro/router.bench.ts) | 直接测源码 RadixRouter，同步注册、静态、动态、多参数、通配符、未命中和轮换 ID |
| [parsers](micro/parsers.bench.ts) | 复用同一输入比较 Query、Cookie、单个 Cookie 读取，功能测试只校验解析结果 |
| [handler](micro/handler.bench.ts) | 构建包的 defineRoutes 处理器，普通值、Response、Query 与 Body 校验 |
| [server](micro/server.bench.ts) | Server.fetch，包含 Request 构造、中间件、401、404 和 405 |
| [http](macro/http.bench.ts) | 进程内模拟 API。混合场景每批 200 个请求，预热 2 批，每轮 20 批，单位为批次/秒 |
| [middleware](micro/middleware.bench.mjs) | 每个场景预热 5 轮，再计时 11 轮，每轮 20,000 次，输出整轮毫秒数 |

`simple` 和 `four` 复用 GET 请求，分别为零层和四层全局中间件。这两项包含重复分发的隔离开销，普通网络请求更接近 fresh。`fresh` 和 `onion` 每次新建请求，后者还会在返回时逐层添加响应头。可单独测指定构建。进程内 ops/s 无法直接换算成网络 RPS。

```sh
node benchmarks/micro/middleware.bench.mjs local four 20000 11
bun benchmarks/micro/middleware.bench.mjs ./dist/index.bun.mjs onion 20000 11
```

## 真实 HTTP 回归

```sh
BENCH_OUTPUT=out.jsonl npm run bench:http -- node
BENCH_OUTPUT=out.jsonl npm run bench:http -- bun
# 可选第二个参数为已经构建的对照入口，需能独立解析依赖
npm run bench:http -- node ../baseline/dist/index.node.mjs
npm run bench:http -- bun ../baseline/dist/index.bun.mjs
```

Node 启动驱动，工作进程按各自包条件加载 `vafast`，使用相同的 `serve()`。旧构建只有通用入口时可传入其 `dist/index.mjs`。固定 JSON 每次创建对象，动态接口读取 ID 并做四层请求头检查。先验证两个不同 ID 及每层单独返回 403 的响应。wrk 使用 2 线程、32 连接，预热 2 秒后跑 3 轮，每轮 3 秒。对照构建与当前构建交替受压。

RPS 和 P99 取三轮各自的中位数，峰值 RSS 取服务进程每 100 ms 自采样的正式轮次最大值。输出 JSONL 包含 wrk 原文。请求错误、启动失败、缺失采样或响应不符合预期均使任务失败。[HTTP performance 工作流](../.github/workflows/http-performance.yml) 对吞吐下降超过 15% 或峰值 RSS 上升超过 25% 给出复测警告。

[serve-compare.ts](serve-compare.ts) 仅比较 Bun 内的两个原始 HTTP API，不加载框架。
