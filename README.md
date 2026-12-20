# Vafast 🚀

[![npm version](https://badge.fury.io/js/vafast.svg)](https://badge.fury.io/js/vafast)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0+-3178C6?logo=typescript)](https://www.typescriptlang.org/)

**超高性能的 TypeScript Web 框架，类型安全、轻量、快速。**

> Vafast 不只是框架，更是一种 **结构、清晰、可控** 的开发哲学。

## 🚀 快速开始

```bash
npx create-vafast-app
```

按照提示输入项目名称，然后运行：

```bash
cd my-vafast-app
npm install
npm run dev
```

访问 [http://localhost:3000](http://localhost:3000) 即可看到 "Hello Vafast!"。

> 💡 想要手动配置？查看 [安装](#-安装) 部分。

## ⚡ 性能与验证

2026-12-21，未发布的 Vafast 0.9.0-beta.2 与 Elysia 1.4.34、Go 1.27.5 做了同机短测。动态路由执行四次请求头检查，每秒请求数与服务进程 RSS 如下。

| 实现 | 单进程请求/秒 | 单进程 RSS MiB | 4 路请求/秒 | 4 路 RSS MiB |
|---|---:|---:|---:|---:|
| Vafast · Bun | 187,575 | 60.4 | 235,726 | 205.6 |
| Elysia · Bun | 228,639 | 52.5 | 235,447 | 179.0 |
| Vafast · Node | 122,567 | 144.9 | 231,071 | 479.5 |
| Elysia · Node | 154,997 | 110.0 | 234,545 | 430.2 |
| Go net/http | 168,418 | 17.3 | 229,720 | 19.4 |

单进程下 Vafast 吞吐比 Elysia 在 Bun 上低 18.0%，在 Node 上低 20.9%。4 路使用四个 JS 服务进程，Go 使用一个进程并设置 GOMAXPROCS=4。压测端和服务端共用机器，后台有其他负载。4 路数据接近，无法据此判断各自的性能上限。[查看纯文本、固定 JSON、动态路由和测试条件](benchmarks/results/2026-12-21/beta2/README.md)。

### 历史优化对照

2026-12-20 本地未发布构建，Apple M6、macOS arm64、24 GiB。下表对比本轮 Node 请求代理调整前后，统一依赖和 `serve()` 入口。单服务进程，wrk 同机 2 线程、32 条长连接。每组预热 2 秒，轮换顺序串行加压，每轮 2 秒。第二组反转服务启动顺序。Node 固定 JSON 共 12 轮，其余各 8 轮。

| 运行时 | 场景 | 请求/秒 | 吞吐变化 | P99 毫秒 | RSS MiB | CPU % |
|---|---|---:|---:|---:|---:|---:|
| Node 26.15.1 | 固定 JSON | 136,494 → 140,083 | +2.63% | 0.595 → 0.542 | 126.8 → 120.8 | 93.8 → 94.1 |
| Node 26.15.1 | 动态四层 | 129,372 → 129,133 | -0.19% | 0.556 → 0.546 | 133.9 → 133.9 | 94.7 → 95.7 |
| Bun 1.5.0 | 固定 JSON | 207,227 → 199,695 | -3.63% | 0.391 → 0.432 | 64.2 → 63.8 | 94.9 → 95.3 |
| Bun 1.5.0 | 动态四层 | 192,802 → 186,621 | -3.21% | 0.426 → 0.458 | 62.9 → 63.5 | 95.7 → 96.1 |

各列分别取中位数。RSS 为每轮服务进程常驻内存采样的中位数，不含压测端。100% CPU 约等于一个逻辑核。上次固定 JSON 下降 5.20% 的现象未稳定复现。本次另测架构修订前的基线为 139,307 请求/秒，最终构建与它相差 +0.56%。短测有波动，数据不代表稳定的生产提速。

Bun 另做逐轮重启复测，轮换首测版本，每份构建各 6 轮。每轮预热 2 秒、正式压测 2 秒，固定 JSON 为 205,996 → 199,731 请求/秒（-3.04%），动态四层为 187,060 → 190,906 请求/秒（+2.06%）。固定 JSON 复测中有 3 轮变快、3 轮变慢，中位数仍偏低。这组结果单独列示，未与常驻进程数据混合。 最后将两份构建依次复制到同一目录，使用相同入口路径逐轮重启，每份各测 10 轮。Bun 固定 JSON 为 204,961 → 201,419 请求/秒（-1.73%），优化后有 4 轮吞吐更高。

2026-12-21 [Bun 固定 JSON 复测与并发验证](benchmarks/results/2026-12-21/README.md) 将每轮改为 10 秒，12 组成对结果为 195,035 → 198,278 请求/秒（+1.66%）。优化前有一次超时，已保留原始结果并重测整组。

beta.2 在 Node 22、24、26 和 Bun 1.5 各通过 590 项框架测试、55 项安装包检查（含 18 项本地补充）和 10 项中间件联测。22 个本地项目未发现新增类型错误。对照 npm 0.8.5，1,818 次路由匹配的处理器和参数均一致。权限、日志、Webhook 对动态路径和尾斜杠的处理有修正，详见[兼容性说明](benchmarks/results/2026-12-20/review/README.md)。

[Node 固定 JSON 排查与逐轮结果](benchmarks/results/2026-12-20/node-json/README.md) · [架构修订实验](benchmarks/results/2026-12-20/review/README.md) · [跨框架、PM2 和计算实验](benchmarks/results/2026-12-20/README.md) · [复测命令](benchmarks/README.md) · [测试说明](tests/README.md)

## 📦 安装

### 方式一：使用脚手架（推荐）

使用官方脚手架快速创建项目：

```bash
npx create-vafast-app
```

### 方式二：手动安装

在现有项目中安装：

```bash
npm install vafast
```

然后创建 `index.ts`：

```typescript
import { Server, defineRoute, defineRoutes, serve } from 'vafast';

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/',
    handler: () => 'Hello Vafast!'
  })
]);

const server = new Server(routes);
serve({ fetch: server.fetch, port: 3000 }, () => {
  console.log("🚀 Server running at http://localhost:3000");
});
```

运行：

```bash
npx tsx index.ts
```

## 💡 设计哲学

### 结构即真相 — 无装饰器，无链式魔法

**Elysia 完整示例：**
```typescript
import { Elysia } from 'elysia';

const app = new Elysia()
  .get('/users', () => 'list users')
  .post('/users', ({ body }) => body)
  .get('/users/:id', ({ params }) => `User ${params.id}`)
  .use(somePlugin);  // 插件作用域？要看文档

export default app;
```

**Hono 完整示例：**
```typescript
import { Hono } from 'hono';

const app = new Hono();
app.get('/users', (c) => c.text('list users'));
app.post('/users', async (c) => c.json(await c.req.json()));
app.get('/users/:id', (c) => c.text(`User ${c.req.param('id')}`));

export default app;
```

**Vafast 完整示例：**
```typescript
import { Server, defineRoute, defineRoutes } from 'vafast';

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/users',
    handler: () => 'list users'
  }),
  defineRoute({
    method: 'POST',
    path: '/users',
    handler: ({ body }) => body
  }),
  defineRoute({
    method: 'GET',
    path: '/users/:id',
    handler: ({ params }) => `User ${params.id}`
  }),
]);

const server = new Server(routes);
export default { fetch: server.fetch };
```

**对比：Vafast 的路由是一个数组，一眼看清所有 API 端点。**

### 错误即数据 — 不是混乱，是契约

**Hono 完整示例：**
```typescript
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';

const app = new Hono();

app.get('/user', (c) => {
  const name = c.req.query('name');
  if (!name) {
    throw new HTTPException(400, { message: 'Missing name' });
    // 响应格式自己定，没有标准
  }
  return c.text(`Hello, ${name}`);
});

export default app;
```

**Vafast 完整示例：**
```typescript
import { Server, defineRoute, defineRoutes, err } from 'vafast';

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/user',
    handler: ({ query }) => {
      const name = query.name;
      if (!name) {
        throw err.badRequest('Missing name');  // ✨ 简洁！
      }
      return `Hello, ${name}`;
    },
  }),
]);

const server = new Server(routes);
export default { fetch: server.fetch };
// 业务错误: HTTP 4xx/5xx + { code: number, message: string }
```

**对比：Vafast 的 `err()` 函数提供语义化的错误 API，统一的响应格式。**

### 组合优于约定 — 显式优于隐式

**Hono 完整示例：**
```typescript
import { Hono } from 'hono';
import { cors } from 'hono/cors';

const app = new Hono();

// 中间件作用域通过路径匹配，容易出错
app.use('/*', cors());           // 全局
app.use('/api/*', authMiddleware);  // /api/* 但 /api 本身呢？

app.get('/public', (c) => c.text('public'));
app.get('/api/users', (c) => c.text('users'));

export default app;
```

**Vafast 完整示例：**
```typescript
import { Server, defineRoute, defineRoutes, defineMiddleware } from 'vafast';

const authMiddleware = defineMiddleware(async (req, next) => {
  const token = req.headers.get('Authorization');
  if (!token) return new Response('Unauthorized', { status: 401 });
  return next();
});

const routes = defineRoutes([
  // 无中间件
  defineRoute({
    method: 'GET',
    path: '/public',
    handler: () => 'public'
  }),
  // 仅 auth
  defineRoute({
    method: 'GET',
    path: '/api/users',
    middleware: [authMiddleware],
    handler: () => 'users'
  }),
]);

const server = new Server(routes);
export default { fetch: server.fetch };
```

**对比：Vafast 的中间件直接声明在路由上，一目了然。**

### 扩展字段 — 声明式元数据，赋能业务逻辑

**其他框架的问题：**
- 路由定义和元数据分离，难以统一管理
- 需要额外的配置文件或装饰器来存储 webhook、权限、计费等信息
- 元数据查询需要遍历路由或维护独立映射表

**Vafast 完整示例：**
```typescript
import { Server, defineRoute, defineRoutes, getRouteRegistry, defineMiddleware } from 'vafast';

// 计费中间件（基于路由元数据）
const billingMiddleware = defineMiddleware(async (req, next) => {
  const route = getRouteRegistry().get(req.method, new URL(req.url).pathname);
  
  // 从路由元数据读取计费配置
  if (route?.billing) {
    const { price, currency } = route.billing;
    // 执行计费逻辑
    await chargeUser(req, price, currency);
  }
  
  return next();
});

const routes = defineRoutes([
  defineRoute({
    method: 'POST',
    path: '/ai/generate',
    name: 'AI 生成',
    description: '生成 AI 内容',
    // ✨ 扩展字段：计费配置
    billing: { price: 0.01, currency: 'USD' },
    // ✨ 扩展字段：Webhook 事件
    webhook: { eventKey: 'ai.generate', enabled: true },
    // ✨ 扩展字段：权限要求
    permission: 'ai.generate',
    middleware: [billingMiddleware],
    handler: async ({ body }) => {
      const result = await generateAI(body.prompt);
      return { result };
    }
  }),
  defineRoute({
    method: 'GET',
    path: '/users',
    // 免费 API，无需计费
    handler: () => ({ users: [] })
  }),
]);

const server = new Server(routes);

// 查询所有需要计费的 API
const paidRoutes = getRouteRegistry().filter('billing');
// 查询所有 Webhook 事件
const webhookRoutes = getRouteRegistry().filter('webhook');
// 按权限筛选
const aiRoutes = getRouteRegistry().filterBy(r => r.permission?.startsWith('ai.'));
```

**对比：Vafast 的扩展字段让路由定义成为单一数据源，元数据查询、中间件配置、业务逻辑都基于声明式配置。**

### 类型注入 — 跨文件不丢失

**Hono 跨文件类型问题：**
```typescript
// -------- file: app.ts --------
import { Hono } from 'hono';

type Env = { Variables: { user: { id: string; role: string } } };
const app = new Hono<Env>();

// -------- file: routes.ts --------
import { Hono } from 'hono';

// 类型参数丢失！
export function setupRoutes(app: Hono) {
  app.get('/profile', (c) => {
    const user = c.get('user');  // ❌ 类型是 unknown
    return c.json(user);
  });
}
```

**Vafast 跨文件类型完整：**
```typescript
// -------- file: types.ts --------
export type AuthContext = { user: { id: string; role: string } };

// -------- file: middleware/auth.ts --------
import { defineMiddleware } from 'vafast';
import type { AuthContext } from '../types';

// 使用 defineMiddleware 定义带类型的中间件
export const authMiddleware = defineMiddleware<AuthContext>(async (req, next) => {
  const user = await verifyToken(req.headers.get('Authorization'));
  return next({ user });  // 通过 next 传递上下文
});

// -------- file: handlers/profile.ts --------
import { defineRoute } from 'vafast';
import { authMiddleware } from '../middleware/auth';

// 类型在路由级别定义，任意文件都能用！
export const getProfileRoute = defineRoute({
  method: 'GET',
  path: '/profile',
  middleware: [authMiddleware],
  handler: ({ user }) => {
    // ✅ user 自动有类型: { id: string; role: string }
    return { profile: user, isAdmin: user.role === 'admin' };
  }
});

// -------- file: routes.ts --------
import { Server, defineRoutes } from 'vafast';
import { getProfileRoute } from './handlers/profile';

const routes = defineRoutes([
  getProfileRoute,
]);

const server = new Server(routes);
export default { fetch: server.fetch };
```

**对比：Vafast 的类型跟着 Handler 走，而不是跟着 App 实例走。**

### 在 Bun、Cloudflare Workers 和 Node.js 中运行

**Bun 环境完整示例：**
```typescript
import { Server, defineRoute, defineRoutes } from 'vafast';

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/',
    handler: () => 'Hello Bun!'
  })
]);

const server = new Server(routes);
export default { port: 3000, fetch: server.fetch };
```

**Cloudflare Workers 完整示例：**
```typescript
import { Server, defineRoute, defineRoutes } from 'vafast/web';

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/',
    handler: () => 'Hello Workers!'
  })
]);

const server = new Server(routes);
export default { fetch: server.fetch };
```

**Node.js 完整示例：**
```typescript
import { Server, defineRoute, defineRoutes, serve } from 'vafast';

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/',
    handler: () => 'Hello Node!'
  })
]);

const server = new Server(routes);
serve({ fetch: server.fetch, port: 3000 }, () => {
  console.log('Server running on http://localhost:3000');
});
```

**对比：同一套代码，只需改导出方式即可切换运行时。**

### 零样板 — 一个文件，即刻运行

```bash
# ❌ NestJS - 需要脚手架和大量文件
nest new my-app  # 生成 20+ 文件

# ❌ Express - 需要配置和样板代码
npm init && npm install express && mkdir routes controllers...

# ✅ Vafast - 使用脚手架一键创建
npx create-vafast-app

# ✅ 或手动创建 - 一个文件搞定
echo "import { Server, defineRoute, defineRoutes } from 'vafast';
const routes = defineRoutes([defineRoute({ method: 'GET', path: '/', handler: () => 'Hi' })]);
const server = new Server(routes);
export default { fetch: server.fetch };" > index.ts && bun index.ts
```

### 与 Elysia/Hono 详细对比

| 特性 | Elysia | Hono | **Vafast** |
|------|--------|------|------------|
| **路由风格** | 链式 builder | 链式 builder | **声明式数组** |
| **路由一览性** | 分散在链中 | 分散在链中 | **一个数组看全部** |
| **中间件绑定** | .use() 隐式 | .use() 路径匹配 | **显式声明在路由上** |
| **错误类型** | error() 函数 | HTTPException | **VafastError 契约** |
| **类型推断** | 优秀 | 良好 | **优秀 (TypeBox)** |
| **跨文件类型** | ⚠️ 链断裂丢失 | ❌ 实例绑定丢失 | **✅ Handler 级独立** |
| **类型定义位置** | 链式调用上下文 | App 实例泛型 | **Handler 泛型参数** |
| **扩展字段** | ❌ 不支持 | ❌ 不支持 | **✅ 任意扩展字段** |
| **元数据查询** | ❌ 需遍历 | ❌ 需遍历 | **✅ RouteRegistry API** |
| **业务集成** | ⚠️ 需额外配置 | ⚠️ 需额外配置 | **✅ 声明式集成** |
| **学习曲线** | 中等 | 简单 | **简单** |
| **API 风格** | 函数式链 | Express-like | **配置式** |

### 为什么选择 Vafast？

| 如果你... | 选择 |
|----------|------|
| 喜欢链式 API | Elysia 或 Hono |
| **需要路由一览表** | **✅ Vafast** |
| **需要精确中间件控制** | **✅ Vafast** |
| **需要结构化错误** | **✅ Vafast** |
| **需要扩展字段（webhook、计费、权限）** | **✅ Vafast** |
| **需要元数据查询和筛选** | **✅ Vafast (RouteRegistry)** |
| **大型项目多文件拆分** | **✅ Vafast (类型不丢失)** |
| **团队协作类型安全** | **✅ Vafast** |
| **API 网关/微服务场景** | **✅ Vafast (声明式配置)** |
| 从 Express 迁移 | Hono (API 相似) |

## 🎯 核心功能

- ⚡ **JIT 编译验证器** - Schema 验证器编译缓存，避免重复编译
- 🌲 **Radix Tree 路由** - O(k) 时间复杂度的高效路由匹配（详见[路由规则](#路由匹配规则)）
- 🎯 **快速请求解析** - 优化的 Query/Cookie 解析，比标准方法快 2x
- 🔒 **端到端类型安全** - 完整的 TypeScript 类型推断
- 🧩 **灵活中间件系统** - 可组合的中间件架构
- 📡 **SSE 流式响应** - 内置 Server-Sent Events 支持，适用于 AI 聊天、进度更新等场景
- 📦 **零配置** - 开箱即用，无需复杂配置

### 路由匹配规则

Vafast 使用 Radix Tree 实现高效路由匹配，支持以下特性：

**1. 路由类型**

```typescript
// 静态路由
'/users'
'/api/v1/health'

// 动态参数 (:param)
'/users/:id'
'/posts/:postId/comments/:commentId'

// 通配符 (* 或 *name)
'/files/*'           // 匿名通配符，params['*']
'/static/*filepath'  // 命名通配符，params['filepath']
```

**2. 优先级规则（与 Hono/Fastify 一致）**

```
静态路由 > 动态参数 > 通配符
```

```typescript
// 注册顺序不影响优先级
router.register('GET', '/users/:id', dynamicHandler);
router.register('GET', '/users/admin', staticHandler);  // 后注册

// 匹配结果
GET /users/admin   → staticHandler  ✅ 静态优先
GET /users/123     → dynamicHandler
```

**路径与 HTTP 方法**

Vafast 先选择最具体的完整路径，再检查 HTTP 方法。若同时注册 `GET /users/new` 和 `PUT /users/:id`，请求 `PUT /users/new` 会返回 405 和 `Allow: GET`，不会把 `new` 当作用户 ID。

如果静态分支只匹配了路径前缀，路由器会继续尝试参数或通配符分支。例如注册 `GET /users/new/edit` 和 `GET /users/:id/posts` 后，`/users/new/posts` 会匹配第二条路由。GET 可正常访问，POST 返回 405，自动 OPTIONS 默认返回 204，两者都携带 `Allow: GET`。没有完整匹配的路径仍返回 404。

显式注册的 OPTIONS 优先。自动预检沿用匹配路径下第一个允许方法的中间件，实际请求执行对应方法自己的中间件。例如先注册 GET 再注册需要鉴权的 POST，预检可以成功，未授权的 POST 仍会被拒绝。需要单独控制预检时，请显式注册 OPTIONS。

**3. 同一位置支持不同参数名**

不同路由在同一位置可以使用不同的参数名，每个路由独立返回其定义的参数名：

```typescript
// 同一位置（/sessions/ 后）使用不同参数名
router.register('PUT', '/sessions/:id', updateHandler);
router.register('GET', '/sessions/:sessionId/messages', messagesHandler);

// 每个路由返回各自定义的参数名
PUT /sessions/123           → params = { id: '123' }
GET /sessions/456/messages  → params = { sessionId: '456' }

// CRUD 场景完全支持
router.register('GET', '/users/:userId', getHandler);
router.register('PUT', '/users/:id', updateHandler);
router.register('DELETE', '/users/:uid', deleteHandler);

GET /users/1    → { userId: '1' }
PUT /users/2    → { id: '2' }
DELETE /users/3 → { uid: '3' }
```

> 💡 参数名冲突时会输出警告（建议保持一致），但不影响功能。

### 返回值与错误处理

Vafast 提供简洁、对称的响应 API：

```typescript
import { defineRoute, json, err } from 'vafast';

defineRoute({
  method: 'POST',
  path: '/users',
  handler: ({ body }) => {
    // ==================== 成功响应 ====================
    return body                    // 200 + JSON（自动转换）
    return json(body, 201)         // 201 Created
    return json(body, 200, {       // 自定义头部
      'X-Request-Id': 'abc123'
    })
    return 'Hello'                 // 200 + text/plain
    return new Response(...)       // 完全控制

    // ==================== 错误响应 ====================
    throw err.badRequest('参数错误')     // 400
    throw err.unauthorized('请先登录')   // 401
    throw err.forbidden('无权限')        // 403
    throw err.notFound('用户不存在')     // 404
    throw err.conflict('用户名已存在')   // 409
    throw err.unprocessable('无法处理')  // 422
    throw err.internal('服务器错误')     // 500
    throw err('业务错误', 404, 40401)    // HTTP 404, code 40401
  }
})
```

**错误响应契约：**

| 场景 | HTTP | 响应体 |
|------|------|--------|
| 成功 | 2xx | 裸 JSON 业务数据 |
| 非空 application/json 请求体语法错误 | 400 | `{ code: 400, message }` |
| Schema 校验失败 | **422** | `{ code: 422, message, details[] }` |
| 业务/鉴权错误 | 4xx/5xx | `{ code: number, message: string }` |

空 JSON 请求体仍按未提供处理。未声明可公开的异常在 HTTP 和 SSE 中都使用通用提示。通过 `err.*()` 或 `new VafastError(message, { expose: true })` 显式公开的消息仍返回给调用方。全局中间件抛出的业务异常也会在 `Server.fetch` 内转换为响应。

`code` 始终为 **number**（HTTP 状态码或业务码如 `40101`）。

**Schema 校验失败（422）** — 路由定义 `schema` 后自动生效，`details` 透传 TypeBox 原文：

```typescript
// POST body 校验失败示例响应
{
  "code": 422,
  "message": "请求参数校验失败",
  "details": [
    {
      "location": "body",
      "path": "/email",
      "field": "email",
      "message": "Expected string to match 'email' format",
      "value": "2212"
    },
    {
      "location": "body",
      "path": "/receiver/name",
      "field": "receiver.name",
      "message": "Expected string length greater or equal to 1",
      "value": ""
    }
  ]
}
```

- `path`：TypeBox JSON Pointer（`/orderIds/0`）
- `field`：表单字段路径（`orderIds.0`）
- `message`：**TypeBox 英文原文**，框架不做翻译

```typescript
import { ValidationFailedError, isValidationFailedError } from 'vafast';

// handler 内也可手动抛出（少见）
throw new ValidationFailedError([
  { location: 'body', path: '/email', field: 'email', message: '...' },
]);
```

**API 速查表：**

| 场景 | 写法 | 结果 |
|------|------|------|
| 查询成功 | `return data` | 200 + JSON |
| 创建成功 | `return json(data, 201)` | 201 + JSON |
| 参数错误 | `throw err.badRequest()` | 400 |
| 未授权 | `throw err.unauthorized()` | 401 |
| 禁止访问 | `throw err.forbidden()` | 403 |
| 未找到 | `throw err.notFound()` | 404 |
| 资源冲突 | `throw err.conflict()` | 409 |
| 无法处理 | `throw err.unprocessable()` | 422 |
| 服务器错误 | `throw err.internal()` | 500 |
| Schema 校验 | 自动（defineRoute.schema） | 422 + details |

### SSE 流式响应

通过 `sse: true` 显式声明 SSE 端点，适用于 AI 聊天、进度更新等场景。

**简单模式（推荐）** - 直接 yield 任意数据：

```typescript
import { defineRoute, defineRoutes, Type } from 'vafast'

const routes = defineRoutes([
  // AI 聊天场景
  defineRoute({
    method: 'POST',
    path: '/chat/stream',
    sse: true,
    schema: { body: Type.Object({ message: Type.String() }) },
    handler: async function* ({ body }) {
      // 直接 yield 数据，框架自动包装为 SSE data 字段
      yield { type: 'start', input: body.message }
      
      for await (const chunk of aiStream(body.message)) {
        yield { type: 'text_delta', content: chunk }
      }
      
      yield { type: 'done', usage: { tokens: 100 } }
    },
  }),
  
  // 进度更新场景
  defineRoute({
    method: 'GET',
    path: '/tasks/:taskId/progress',
    sse: true,
    schema: { params: Type.Object({ taskId: Type.String() }) },
    handler: async function* ({ params }) {
      for (let i = 0; i <= 100; i += 10) {
        yield { progress: i, taskId: params.taskId }
        await new Promise(r => setTimeout(r, 100))
      }
    },
  }),
])
```

**高级模式** - 需要设置 SSE event/id/retry 时使用 `sse()` 函数：

```typescript
import { sse } from 'vafast'

handler: async function* () {
  // 带事件名称
  yield sse({ event: 'status' }, { ready: true })

  // 带事件 ID 和重试间隔
  yield sse({ event: 'update', id: '42', retry: 5000 }, { value: 1 })
}
```

> 📖 详细文档见 [docs/sse.md](./docs/sse.md)

### 类型安全的路由

```typescript
import { Server, defineRoute, defineRoutes, Type } from 'vafast';

const routes = defineRoutes([
  defineRoute({
    method: 'POST',
    path: '/users',
    schema: {
      body: Type.Object({ name: Type.String(), email: Type.String() })
    },
    handler: ({ body }) => {
      // body.name 和 body.email 自动类型推断
      return { success: true, user: body };
    }
  })
]);

const server = new Server(routes);
export default { port: 3000, fetch: server.fetch };
```

### 路径参数

```typescript
defineRoute({
  method: 'GET',
  path: '/users/:id',
  schema: {
    params: Type.Object({ id: Type.String() })
  },
  handler: ({ params }) => ({ userId: params.id })
})
```

### 上传限制和请求取消

Node 和 Bun 共用 `serve({ fetch: app.fetch, bodyLimit: 16 * 1024 * 1024, timeout: { requestTimeout: 30000 } })`。

- `bodyLimit` 默认 1 MiB，设为 0 取消限制。已知长度超限时直接返回 413。分块请求在读取时累计字节，包含 multipart 分隔符和表单字段。流式处理器应在完整读取并校验后提交写操作。响应已开始后无法改写状态码，超限将关闭连接。
- `requestTimeout` 默认 0。超时返回 504，同时触发 `req.signal`。用 `fetch(url, { signal: req.signal })` 将取消传给上游。处理器返回 Response 后计时结束，SSE 等长连接仍可继续传输。
- 这两项配置属于 Vafast 的 HTTP 适配器。直接调用 `app.fetch(request)` 或使用其他 HTTP 服务器时，由调用方管理大小限制和超时。

### 查询参数转换

默认保持原始查询值。路由显式设置 `schema.coerceQuery` 后，先转换再执行 TypeBox 校验。

```ts
defineRoute({
  method: "GET",
  path: "/items",
  schema: {
    coerceQuery: true,
    query: Type.Object({ page: Type.Integer({ minimum: 1 }), active: Type.Boolean() })
  },
  handler: ({ query }) => query
})
```

`/items?page=2&active=false` 得到数字 2 和布尔值 false。支持十进制数、整数、精确小写的 true 和 false、嵌套对象和数组。数组字段允许单值或重复参数。字符串字段不转换。整数拒绝小数、指数及超出安全范围的值。非法值仍按 schema 返回 422。联合类型不自动猜测分支。

### 中间件

`next({ user })` 仍可通过 `ctx.user` 读取。所有注入值也可以从 `ctx.locals` 获取。与 `req`、`body`、`query`、`params`、`headers`、`cookies`、`locals` 重名的字段不会覆盖框架上下文。中间件已读取请求体时可用 `next({ body })` 移交解析结果，该值须先通过路由校验。


```typescript
import { defineMiddleware } from 'vafast';

const authMiddleware = defineMiddleware(async (req, next) => {
  const token = req.headers.get('Authorization');
  if (!token) return new Response('Unauthorized', { status: 401 });
  return next();
});

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/protected',
    middleware: [authMiddleware],
    handler: () => ({ secret: 'data' })
  })
]);
```

### 嵌套路由

```typescript
const routes = defineRoutes([
  defineRoute({
    path: '/api',
    middleware: [apiMiddleware],
    children: [
      defineRoute({
        method: 'GET',
        path: '/users',
        handler: getUsers
      }),
      defineRoute({
        method: 'POST',
        path: '/users',
        handler: createUser
      }),
      defineRoute({
        path: '/users/:id',
        children: [
          defineRoute({
            method: 'GET',
            path: '/',
            handler: getUser
          }),
          defineRoute({
            method: 'PUT',
            path: '/',
            handler: updateUser
          }),
          defineRoute({
            method: 'DELETE',
            path: '/',
            handler: deleteUser
          }),
        ]
      })
    ]
  })
]);
```

### 父级中间件类型注入 (withContext)

当中间件在父级定义，子路由需要使用 `withContext` 获得类型推断：

```typescript
import { defineRoute, defineRoutes, withContext } from 'vafast'

// 创建带 UserInfo 上下文的路由定义器
const defineAuthRoute = withContext<{ userInfo: UserInfo }>()

const routes = defineRoutes([
  defineRoute({
    path: '/api',
    middleware: [authMiddleware],  // 父级中间件注入 userInfo
    children: [
      defineAuthRoute({  // ← 使用 defineAuthRoute
        method: 'GET',
        path: '/profile',
        handler: ({ userInfo }) => {
          // ✅ userInfo 自动有类型！
          return { id: userInfo.id }
        }
      })
    ]
  })
])
```

> 📖 详细文档：[withContext 使用指南](./docs/with-context.md)

### JIT 编译验证器

Vafast 内置验证器 JIT 编译，自动缓存编译后的验证器：

```typescript
import { createValidator, validateFast, precompileSchemas, Type } from 'vafast';

const UserSchema = Type.Object({
  name: Type.String(),
  age: Type.Number()
});

// 方式一：自动缓存（推荐）
// 首次调用编译，后续调用使用缓存
const result = validateFast(UserSchema, data);

// 方式二：预编译验证器（最高性能）
const validateUser = createValidator(UserSchema);
const isValid = validateUser(data);

// 启动时预编译（避免首次请求开销）
precompileSchemas([UserSchema, PostSchema, CommentSchema]);
```

**性能效果：首次编译后，10000 次验证仅需 ~5ms**

### 内置 Format 验证器

Vafast 内置 30+ 常用 format 验证器，**导入框架时自动注册**，对标 Zod 的内置验证：

```typescript
import { defineRoute, defineRoutes, Type } from 'vafast';

// 直接使用内置 format，无需手动注册
const UserSchema = Type.Object({
  email: Type.String({ format: 'email' }),
  phone: Type.String({ format: 'phone' }),       // 中国手机号
  website: Type.String({ format: 'url' }),
  avatar: Type.String({ format: 'uuid' }),
  createdAt: Type.String({ format: 'date-time' }),
});

const routes = defineRoutes([
  defineRoute({
    method: 'POST',
    path: '/users',
    schema: { body: UserSchema },
    handler: ({ body }) => {
      return { success: true, user: body };
    }
  })
]);
```

**支持的 Format 列表：**

| 分类 | Format | 说明 |
|------|--------|------|
| **标识符** | `email`, `uuid`, `uuid-any`, `cuid`, `cuid2`, `ulid`, `nanoid`, `objectid`, `slug` | 各种 ID 格式 |
| **网络** | `url`, `uri`, `ipv4`, `ipv6`, `ip`, `cidr`, `hostname` | 网络地址 |
| **日期时间** | `date`, `time`, `date-time`, `datetime`, `duration` | ISO 8601 格式 |
| **手机号** | `phone` (中国), `phone-cn`, `phone-e164` (国际) | 电话号码 |
| **编码** | `base64`, `base64url`, `jwt` | 编码格式 |
| **颜色** | `hex-color`, `rgb-color`, `color` | 颜色值 |
| **其他** | `emoji`, `semver`, `credit-card` | 特殊格式 |

> **源码位置：** `src/utils/formats.ts` - 框架启动时自动注册所有 format 验证器

**自定义 Format：**

```typescript
import { registerFormat, Patterns } from 'vafast';

// 注册自定义 format
registerFormat('order-id', (v) => /^ORD-\d{8}$/.test(v));

// 使用内置正则（供外部使用）
const isEmail = Patterns.EMAIL.test('test@example.com');
```

### 路由注册表 (RouteRegistry) — 声明式元数据，赋能业务逻辑

Vafast 的声明式路由支持**任意扩展字段**，让路由定义成为业务逻辑的单一数据源。适用于 API 文档生成、Webhook 事件注册、权限检查、**按 API 计费**等场景：

```typescript
import { Server, defineRoute, defineRoutes, getRouteRegistry, defineMiddleware } from 'vafast';

// 计费中间件：基于路由元数据自动计费
const billingMiddleware = defineMiddleware(async (req, next) => {
  const registry = getRouteRegistry();
  const url = new URL(req.url);
  const route = registry.get(req.method, url.pathname);
  
  if (route?.billing) {
    const { price, currency, unit } = route.billing;
    const userId = getUserId(req);
    
    // 执行计费逻辑
    await chargeUser(userId, {
      api: `${req.method} ${url.pathname}`,
      price,
      currency,
      unit, // 'request' | 'token' | 'minute'
    });
  }
  
  return next();
});

// 定义带扩展字段的路由
const routes = defineRoutes([
  defineRoute({
    method: 'POST',
    path: '/auth/signIn',
    name: '用户登录',
    description: '用户通过邮箱密码登录',
    handler: signInHandler,
    // ✨ 扩展字段：Webhook 事件
    webhook: { eventKey: 'auth.signIn', enabled: true },
  }),
  defineRoute({
    method: 'POST',
    path: '/ai/generate',
    name: 'AI 生成',
    description: '生成 AI 内容',
    // ✨ 扩展字段：按请求计费
    billing: { price: 0.01, currency: 'USD', unit: 'request' },
    // ✨ 扩展字段：权限要求
    permission: 'ai.generate',
    middleware: [billingMiddleware],
    handler: async ({ body }) => {
      return await generateAI(body.prompt);
    }
  }),
  defineRoute({
    method: 'POST',
    path: '/ai/chat',
    name: 'AI 对话',
    // ✨ 扩展字段：按 token 计费
    billing: { price: 0.0001, currency: 'USD', unit: 'token' },
    permission: 'ai.chat',
    middleware: [billingMiddleware],
    handler: async ({ body }) => {
      return await chatAI(body.message);
    }
  }),
  defineRoute({
    method: 'GET',
    path: '/users',
    handler: getUsersHandler,
    permission: 'users.read',
    // 免费 API，无需计费配置
  }),
]);

const server = new Server(routes);

// Server 创建时自动设置全局注册表，直接使用即可
const registry = getRouteRegistry();

// 查询路由元信息
const route = registry.get('POST', '/ai/generate');
console.log(route?.name);        // 'AI 生成'
console.log(route?.billing);     // { price: 0.01, currency: 'USD', unit: 'request' }
console.log(route?.permission);  // 'ai.generate'

// 筛选有特定字段的路由
const webhookRoutes = registry.filter('webhook');      // 所有 Webhook 事件
const paidRoutes = registry.filter('billing');         // 所有付费 API
const aiRoutes = registry.filterBy(r => r.permission?.startsWith('ai.')); // AI 相关 API

// 按分类获取
const authRoutes = registry.getByCategory('auth');
const aiCategoryRoutes = registry.getByCategory('ai');

// 获取所有分类
const categories = registry.getCategories();  // ['auth', 'ai', 'users']
```

**扩展字段的优势：**

1. **单一数据源**：路由定义包含所有元数据，无需额外配置文件
2. **类型安全**：扩展字段在 TypeScript 中完全类型化
3. **运行时查询**：通过 `RouteRegistry` API 动态查询和筛选
4. **业务集成**：中间件可直接读取路由元数据，实现计费、权限、审计等功能
5. **API 网关友好**：声明式配置完美适配网关场景

**Registry 实例方法：**

| 方法 | 说明 |
|------|------|
| `getAll()` | 获取所有路由元信息 |
| `get(method, path)` | 按 method+path 查询 |
| `has(method, path)` | 检查路由是否存在 |
| `getByCategory(category)` | 按分类获取路由 |
| `getCategories()` | 获取所有分类 |
| `filter(field)` | 筛选有特定字段的路由 |
| `filterBy(predicate)` | 自定义条件筛选 |
| `forEach(callback)` | 遍历所有路由 |
| `map(callback)` | 映射所有路由 |
| `size` | 路由数量 |

**全局便捷函数（Server 创建后自动可用）：**

```typescript
import {
  getRouteRegistry,  // 获取全局注册表实例
  getRoute,          // 快速查询单个路由
  getAllRoutes,      // 获取所有路由
  filterRoutes,      // 按字段筛选
  getRoutesByMethod, // 按 HTTP 方法获取
} from 'vafast'

// 方式一：使用全局注册表实例
const registry = getRouteRegistry()
const route = registry.get('POST', '/users')

// 方式二：使用便捷函数（推荐，更简洁）
const route = getRoute('POST', '/users')
const allRoutes = getAllRoutes()
const webhookRoutes = filterRoutes('webhook')
const getRoutes = getRoutesByMethod('GET')
const postRoutes = getRoutesByMethod('POST')

// 按路径前缀筛选
const authRoutes = getAllRoutes().filter(r => r.path.startsWith('/auth'))
```

Node 和 Bun 的请求内，`getRouteRegistry()` 和 `getApiSpec()` 使用当前 Server 的注册表，支持异步中间件和 SSE。在请求之外，使用 `app.getApiSpec()` 明确选择服务，或传入 `getApiSpec(routes)` 指定路由。请求外的无参调用沿用最后一次注册路由的默认注册表。

**中间件与路由元数据**

启用请求日志的服务建议配套升级核心和 `@vafast/request-logger`。新版日志中间件读到分块请求超限时保留 413 日志，并终止后续鉴权和业务处理。其余服务可先升级核心，再按需更新插件。新版插件在 Node 和 Bun 上优先使用适配器提供的 `req.ip`。直连时保持 `trustProxy: false`。经反向代理时，配置可信代理并让入口覆盖客户端传入的转发头。IPv4 CIDR 前缀支持 0 到 32，非法网段不会命中。注意 `0.0.0.0/0` 信任所有 IPv4 来源。如果 `X-Forwarded-For` 和 `X-Real-IP` 不同，启用代理信任后默认限流键可能变化。自定义 `generator` 不受影响。参见[中间件兼容性验证](./tests/ecosystem/README.md)。

- Node 和 Bun 的中间件可用 `getRoute(req.method, new URL(req.url).pathname)`。当实际 URL 带参数、尾斜杠或重复斜杠时，查询沿用分发时的路径优先规则。请求外的 `getRoute()` 和 `registry.get()` 仍按注册字符串精确查询。Web 中请用 `getRouteRegistry(req).resolve(method, pathname)`。
- 原先漏掉的权限、`log: false` 和 Webhook 声明会生效。动态路由使用权限或 Webhook 插件时，建议显式设置稳定的权限名和事件名，避免插件根据每个实际 ID 生成不同的名称。
- 注册时固定中间件列表。要替换鉴权逻辑，请用 `addRoute` 或 `addRoutes` 重新注册。仅修改传入的数组对业务请求和预检都无效。
- 每次请求使用独立的 Request。重复分发同一对象会克隆，保留 IP 信息，隔离中间件上下文和路由参数。已消费或锁定的请求体不能克隆。跨应用共享同一请求后，显式查询归属会失败，请直接用对应的 `app.getApiSpec()`。

### API Spec 生成

Vafast 提供 `getApiSpec` 用于生成 API 规范，支持跨仓库类型同步和 AI 工具函数生成：

```typescript
import { Server, defineRoute, defineRoutes, getApiSpec } from 'vafast';

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/users',
    handler: getUsers
  }),
  defineRoute({
    method: 'POST',
    path: '/users',
    handler: createUser
  }),
  // 添加 API Spec 接口
  defineRoute({
    method: 'GET',
    path: '/api-spec',
    handler: getApiSpec  // 直接作为 handler
  }),
]);

const server = new Server(routes);
```

**三种使用方式：**

```typescript
// 方式 1：直接作为 handler（推荐，最简洁）
{ method: 'GET', path: '/api-spec', handler: getApiSpec }

// 方式 2：显式传参（只暴露公开 API）
{ handler: () => getApiSpec(publicRoutes) }

// 方式 3：本地使用（CLI、测试）
const spec = getApiSpec()
```

**返回格式：**

```json
{
  "version": "1.0.0",
  "generatedAt": "2024-01-01T00:00:00.000Z",
  "routes": [
    {
      "method": "GET",
      "path": "/users",
      "name": "get_users",
      "description": "获取用户列表",
      "schema": { "query": { "type": "object", ... } }
    }
  ]
}
```

### AI 工具函数生成

`generateAITools` 可将路由转换为 OpenAI Function Calling / Claude Tools 格式：

```typescript
import { generateAITools } from 'vafast';

const tools = generateAITools(routes);
// [
//   { name: 'get_users', description: '获取用户列表', parameters: {...} },
//   { name: 'create_user', description: '创建用户', parameters: {...} }
// ]

// 直接用于 AI 调用
const response = await openai.chat.completions.create({
  model: 'gpt-4',
  messages: [...],
  tools: tools.map(t => ({ type: 'function', function: t }))
});
```

### 跨仓库类型同步 (CLI)

对于多仓库项目，使用 `@vafast/cli` 从远程服务同步类型：

```bash
# 安装 CLI
npm install -D @vafast/cli

# 从服务端同步类型
npx vafast sync --url http://localhost:9002 \
  --endpoint /restfulApi/api-spec \
  --out src/types/api/ones.generated.ts \
  --strip-prefix /restfulApi
```

**生成的类型文件：**

```typescript
// src/types/api/ones.generated.ts
import type { Client, EdenClient } from '@vafast/api-client'
import { eden } from '@vafast/api-client'

export type Api = {
  users: {
    get: { query: { page?: number }; return: any }
    post: { body: { name: string; email: string }; return: any }
  }
}

export function createApiClient(client: Client): EdenClient<Api> {
  return eden<Api>(client)
}

// 使用
import { createClient } from '@vafast/api-client'
import { createApiClient } from './types/api/ones.generated'

const client = createClient({ baseURL: '/restfulApi', timeout: 30000 })
const api = createApiClient(client)

const { data, error } = await api.users.get({ page: 1 })
```

## 📊 内置监控

`monitored.getPathStats("/items/42")` 合并匹配同一路径的各方法模板。可传第二个参数 `"POST"` 单独查看该方法，或直接用 `"/items/:id"` 查看特定模板。

`byPath` 默认按路由模板聚合，例子为 `/users/:id`。原始记录、回调和排除规则继续使用实际路径。`getPathStats("/users/42")` 可查询对应模板的合计。按实际路径统计可设置 `groupByRoute: false`。`maxPaths` 默认等于 `maxRecords`（1000），超过上限时移除最近最少使用的条目，包括未匹配路径。两个上限均需为正整数。

零依赖的性能监控，一行代码启用：

```typescript
import { Server } from 'vafast';
import { withMonitoring } from 'vafast/monitoring';

const server = new Server(routes);
const monitored = withMonitoring(server, {
  slowThreshold: 500,
  excludePaths: ['/health']
});

// 获取监控状态
const status = monitored.getMonitoringStatus();
console.log(`P99: ${status.p99}ms, RPS: ${status.rps}`);
```

**特性：**
- P50/P95/P99 百分位数
- 时间窗口统计（1分钟/5分钟/1小时）
- RPS 计算、状态码分布
- 按路径统计、内存监控
- 采样率控制、路径排除
- 自定义回调（onRequest/onSlowRequest）

<a id="monitoring-retention"></a>

**统计口径**　累计请求数、成功和失败次数、状态码、平均与极值统计从启动或最近一次重置开始，只计算已采样且未排除的请求。`maxRecords` 限制明细和百分位数的样本量。路径按 `maxPaths` 独立淘汰。

RPS 按最近 10 个自然秒的请求数除以 10。1 分钟、5 分钟、1 小时和不超过一小时的整秒窗口使用秒级汇总，包含当前尚未结束的一秒，窗口边缘最多有不到一秒的误差。其他自定义窗口只查询仍保留的明细。监控回调失败会记录错误，业务响应照常返回。

## 🔧 运行时支持

Node 和 Bun 使用同一个入口，不需要环境判断或手动设置适配器。

```typescript
import { Server, defineRoutes, serve } from 'vafast';

const app = new Server(defineRoutes([
  { method: 'GET', path: '/users/:id', handler: ({ params }) => ({ id: params.id }) }
]));

const service = serve({ fetch: app.fetch, port: 3000 }, () => {
  console.log('Listening on', service.port);
});
// 停机时可调用 await service.shutdown()。
```

- `vafast` 与 `vafast/mod` 共用一套类型声明。通过包名导入时，Node 只加载 Node 适配器，Bun 选择 Bun 入口。未识别运行时条件的构建工具保留 Node 和 Bun 自动检测。跨平台打包时请为目标运行时配置解析条件，或将 `vafast` 设为外部依赖。
- 在 Node 上使用 `node:http`，在 Bun 上自动使用 `Bun.serve`。两端共用 `bodyLimit`、`trustProxy`、`timeout.requestTimeout`、`onError` 和 `gracefulShutdown`。使用 `port: 0` 时在启动回调里读取分配的端口。
- Bun 使用原生 HTTP 服务，所有请求经统一的 Fetch 处理器分发。动态路径参数保留原始编码，例如 `/items/a%20b` 的 `id` 为 `a%20b`。新增路由、覆盖路由和添加中间件在启动后也会生效。
- 显式设置 `headersTimeout` 或 `keepAliveTimeout` 时使用 Node HTTP 适配器。Bun 下为 `service.server` 添加 `upgrade`、`connection` 等底层 HTTP 监听器时，原生服务停止接受新连接，由 Node HTTP 适配器在同一端口继续监听，已有请求可以完成。请在启动阶段注册这些监听器。
- 深度依赖 Node 套接字、连接统计或 HTTP Server 扩展的服务可以在两个运行时统一从 `vafast/node-server` 导入 `serve`，从一开始就使用 Node HTTP 适配器，避免切换监听端口的短暂窗口。
- Node 对框架创建的小文本和 JSON 直接写入响应。流、自定义 Response、已读取或锁定的正文仍走常规处理，不能靠手动设置 Content-Length 启用优化。

**Bun 原生写法（仅限 Bun）：**
```typescript
export default { port: 3000, fetch: server.fetch };
```

### Cloudflare Workers、Deno 和其他 Fetch 运行时

路由、中间件和校验逻辑可以与 Node、Bun 共用。Workers 接收标准的 `Request` 并返回 `Response`，入口只需导出 `fetch`。

```typescript
import { Server, defineRoutes } from 'vafast/web';

const app = new Server(defineRoutes([
  { method: 'GET', path: '/users/:id', handler: ({ params }) => ({ id: params.id }) }
]));

export default { fetch: app.fetch };
```

- 解析器启用 `workerd`、`edge-light`、`deno`、`worker` 或 `browser` 时，`vafast` 和 `vafast/mod` 自动选择 Web 入口。TypeScript 的 `customConditions` 需与打包器一致。显式导入 `vafast/web` 可以直接获得 Web 类型和实现。
- Deno 本地监听使用 `Deno.serve(app.fetch)`。其他平台按各自约定导出请求函数。Web 入口无需 Node 兼容开关，使用 TypeBox 解释执行校验，不依赖动态代码生成。
- Web 入口提供 HTTP 路由、中间件、参数解析、校验、API 描述和 SSE。监听端口、请求大小限制、连接超时和 WebSocket 升级由宿主管理。Web 入口不导出 `serve`、组件 SSR 和 Node 监控模块。
- 读取路由元数据时使用 `app.getApiSpec()`、`handler: getApiSpec`、`getApiSpec(ctx)` 或 `getRouteRegistry(ctx.req)`。Web 环境没有隐式的当前应用，请保留原始请求对象，每次分发使用独立的 Request。

## 📚 文档

### 入门
- [快速开始](./docs/getting-started/quickstart.md)
- [示例代码](./examples/)


### 核心概念
- [withContext 使用指南](./docs/with-context.md) - 父级中间件类型注入，解决跨路由类型推断
- [路由设计与网关架构](./docs/router-design.md) - 声明式路由的设计哲学、AI 时代能力、网关优势
- [本地工具模式](./docs/local-tools-mode.md) - 声明式路由作为 AI Tools，无需 HTTP 服务

### 参考
- [服务器优化](./docs/server-optimization.md)
- [认证系统](./docs/auth.md)

## 🤝 贡献

欢迎贡献！请查看 [贡献指南](./CONTRIBUTING.md)。

```bash
git clone https://github.com/vafast/vafast.git
cd vafast
npm install
npm test
```

## 🚀 发布流程

在包含完整 Git 历史和标签的分支上，先提交功能改动，再运行 `npm version patch --no-git-tag-version` 或指定明确的版本号。核对自动生成的 CHANGELOG.md，与包和锁文件一起提交，通过检查后合入 main。在更新后的 main 上运行 `npm run release` 推送与 package.json 一致的版本标签。GitHub Actions 校验版本、构建和测试，通过 npm Trusted Publishing 发布，回装验证后自动更新 CHANGELOG.md 和 GitHub Release。版本标签发布失败可在 Actions 中重跑。

**Commit 规范（用于生成 changelog）：**

```bash
feat: 新增功能      # → 🚀 Features
fix: 修复问题       # → 🐛 Bug Fixes
docs: 更新文档      # → 📝 Documentation
perf: 性能优化      # → ⚡ Performance
refactor: 重构     # → ♻️ Refactors
chore: 杂项        # → 🏠 Chores
```

## 📄 许可证

[MIT](./LICENSE)

---

**Vafast** - 让 Web 开发更快、更安全、更高效！
