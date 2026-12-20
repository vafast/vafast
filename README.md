# Vafast

[![npm](https://img.shields.io/npm/v/vafast.svg)](https://www.npmjs.com/package/vafast)
[![CI](https://github.com/vafast/vafast/actions/workflows/ci.yml/badge.svg)](https://github.com/vafast/vafast/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

Vafast 是一个基于 Web 标准 `Request` 和 `Response` 的 TypeScript 后端框架。把 HTTP 方法、路径、输入校验和处理函数写在同一条路由里，TypeScript 就能从 Schema 推断处理函数的参数类型。

Node.js 和 Bun 共用一套启动代码。部署到 Cloudflare Workers 时，可以复用路由，直接导出 Fetch 处理器。

[中文文档](https://vafast.okayok.ai/) · [English](https://vafast.okayok.ai/en/) · [API 参考](https://vafast.okayok.ai/api) · [更新日志](./CHANGELOG.md)

## 第一个接口

使用 Node.js 22.18+，在空目录中运行以下命令。

```sh
npm init -y
npm install vafast
```

创建 `server.mts`。这个接口会返回路径中的书籍编号。

```ts
import { Server, defineRoute, defineRoutes, serve } from 'vafast'

const app = new Server(defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/books/:id',
    handler: ({ params }) => ({ id: params.id }),
  }),
]))

serve({ port: 3000, fetch: app.fetch })
```

运行 `node server.mts`，再打开一个终端发起请求。

```sh
curl http://localhost:3000/books/42
# {"id":"42"}
```

使用 Bun 时，运行 `bun add vafast` 和 `bun server.mts` 即可。也可以用 `npx create-vafast-app` 创建带项目结构的应用。

## 给接口加上校验和中间件

把路由放到 `app.mts`，方便在服务入口和测试里复用。下面的接口按页查询书籍，并通过中间件给每次请求分配一个 ID。

```ts
import { Server, Type, defineMiddleware, defineRoute, defineRoutes } from 'vafast'

const identify = defineMiddleware<{ requestId: string }>(
  async (_req, next) => next({ requestId: crypto.randomUUID() }),
)

export const app = new Server(defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/books',
    middleware: [identify],
    schema: {
      coerceQuery: true,
      query: Type.Object({ page: Type.Integer({ minimum: 1 }) }),
    },
    handler: ({ query, requestId }) => ({ page: query.page, requestId }),
  }),
]))
```

将 `server.mts` 替换为以下内容，重新启动服务。

```ts
import { serve } from 'vafast'
import { app } from './app.mts'

serve({ port: 3000, fetch: app.fetch })
```

| 请求 | 结果 |
| --- | --- |
| `GET /books?page=2` | 200，返回数字 `2` 和本次请求的 `requestId` |
| `GET /books?page=0` | 422，页码小于 1 |
| `GET /books` | 422，缺少必填参数 `page` |

默认情况下查询参数保留原始值。启用 `coerceQuery` 后，框架先按 Schema 转换参数，再校验。中间件通过 `next()` 传入的值也能从 `ctx.locals` 读取，适合处理与内置字段同名的值。

[路由](https://vafast.okayok.ai/essential/route) · [请求校验](https://vafast.okayok.ai/essential/validation) · [中间件](https://vafast.okayok.ai/middleware) · [流式响应](https://vafast.okayok.ai/essential/sse)

## 不监听端口也能测试

将下面的代码保存为 `app.test.mts`，运行 `node --test app.test.mts`。请求会经过同一套路由、中间件和校验逻辑。

```ts
import assert from 'node:assert/strict'
import test from 'node:test'
import { app } from './app.mts'

test('查询第 2 页', async () => {
  const response = await app.fetch(new Request('http://localhost/books?page=2'))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.page, 2)
  assert.equal(typeof body.requestId, 'string')
})

test('拒绝无效页码', async () => {
  const response = await app.fetch(new Request('http://localhost/books?page=0'))
  assert.equal(response.status, 422)
})
```

## 部署

| 运行环境 | 应用入口 | 启动方式 |
| --- | --- | --- |
| Node.js | `vafast` | `serve({ port: 3000, fetch: app.fetch })`，使用 `node:http` |
| Bun | `vafast` | 同一行代码，默认使用 `Bun.serve` |
| Cloudflare Workers | `vafast/web` | `export default { fetch: app.fetch }` |
| Deno | `vafast/web` | `Deno.serve(app.fetch)` |

部署到 Workers 时，把 `app.mts` 中的导入来源换成 `vafast/web`，再从 Worker 入口导出 `fetch`。端口、连接超时和请求体上限由平台管理。选用中间件时也要确认它支持目标运行环境。

使用 `serve()` 时，默认请求体上限是 1 MiB。上传接口可通过 `bodyLimit` 指定字节数。直连服务保持 `trustProxy: false`，反向代理后面的服务应只信任实际的代理地址。需要 Node HTTP 套接字或底层事件时，可以从 `vafast/node-server` 导入 `serve`。

[部署指南](https://vafast.okayok.ai/patterns/deploy) · [请求体与代理配置](https://vafast.okayok.ai/api#trustproxy)

<a id="monitoring-retention"></a>

## 监控与性能

从 `vafast/monitoring` 导入 `withMonitoring`，用 `withMonitoring(app)` 包装应用。默认按路由模板聚合统计，例如 `/books/42` 和 `/books/99` 计入 `/books/:id`。

累计指标从启动或上次重置起计算，只统计已采样且未排除的请求。`maxRecords` 限制明细和百分位数样本，`maxPaths` 单独限制路径数量。RPS 是最近 10 个自然秒内的请求数除以 10。

- [基准测试方法与复现命令](./benchmarks/README.md)
- [Vafast、Elysia 和 Go 的吞吐、延迟与内存对照](./benchmarks/results/2026-12-21/beta2/README.md)（候选版本的同机短测）
- [中间件与业务兼容性验证](./tests/ecosystem/README.md)

## 参与开发

在仓库根目录安装依赖、构建框架并检查发布包。

```sh
npm ci
npm run build
npm run type-check
npm test
npm run test:package
```

<details>
<summary>维护者发布流程</summary>

在包含完整历史和标签的分支上，提交功能改动后运行 `npm version patch --no-git-tag-version`，也可以指定版本号。核对自动生成的更新日志，将它与包清单、锁文件一起提交。合入主分支后，在最新的 `main` 上运行 `npm run release` 推送版本标签。

[发布工作流](./.github/workflows/publish.yml) 会校验版本、构建并测试，通过 npm Trusted Publishing 发布，再从 npm 安装验证并同步 GitHub Release。若发布后验证失败，可在 Actions 中重跑失败的任务。

</details>

[MIT License](./LICENSE)
