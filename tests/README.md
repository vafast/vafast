# Vafast 测试

本目录包含 Vafast 框架的测试用例。

## 目录结构

```
tests/
├── unit/                # 单元测试
│   ├── router/          # 路由器测试
│   │   └── radix-tree.test.ts
│   ├── server/          # 服务器测试
│   │   └── server.test.ts
│   ├── types/           # 类型测试
│   │   └── create-handler.test.ts
│   ├── basic.test.ts    # 基础功能测试
│   ├── middleware.test.ts
│   ├── nested-routes.test.ts
│   └── ...
├── integration/         # 集成测试
│   ├── dynamic-routes.test.ts
│   ├── route-conflicts.test.ts
│   └── ...
├── core/               # 核心功能测试
│   ├── factory-routes.test.ts
│   └── parsers.test.ts
├── fixtures/           # 测试固件
│   ├── schemas.ts      # 共享 Schema
│   └── middleware.ts   # 共享中间件
├── utils/              # 测试工具
│   └── test-helpers.ts
└── README.md
```

## 运行测试

```bash
# 严格检查框架源码及测试文件（包括 expectTypeOf）
npm run type-check

# 运行单元测试和集成测试，每个用例至少执行一次断言
npm test

# 验证构建产物、严格类型及 HTTP 生命周期（Node 22+）
npm run build && npm run test:package

# 用 Bun 运行完整 Vitest 套件和构建后的 HTTP、流式测试
npm run test:bun

# 运行特定测试文件
npm test tests/unit/server/server.test.ts

# 运行匹配模式的测试
npm test --match "Server"

# 监听模式
npm test --watch
```

在真实 HTTP 端口上，`tests/runtime/adapter.test.mjs` 会中断定长和分块上传，检查取消信号和请求体读取结果。下载测试会暂停读取、逐字节核对 16 MiB 二进制流，并在另一次下载中提前断开，确认服务端收到取消通知。

## 已安装中间件联测

[installed.mjs](ecosystem/installed.mjs) 用真实 npm 包和本地 HTTP 端口检查身份传递、权限拒绝、跨域预检、限流、请求 ID、日志和 Webhook。身份验证使用测试客户端，日志发往本机端口，Webhook 只查询内存中的订阅。限流联测分别关闭和开启代理信任，在真实端口上更换转发头并核对限流键与 429。测试目录应与框架仓库隔离，确保插件和测试使用同一个 Vafast 实例。

并发用例给两个应用注册相同路径，分别配置写入权限和日志开关。同时发送 64 个请求，再重放两个已用过的限流键。逐次核对 200、401、403、429、跨域响应头、请求 ID、身份和日志归属。

在仓库根目录执行以下命令。只需在有权限读取这些包的环境安装，框架的生产依赖不变。

```sh
npm run build
consumer=$(mktemp -d)
npm pack --pack-destination "$consumer"
cp tests/ecosystem/installed.mjs "$consumer/"
(
  cd "$consumer" || exit 1
  echo '{"private":true,"type":"module"}' > package.json
  npm install --ignore-scripts --no-audit --no-fund ./vafast-*.tgz \
    @vafast/auth-middleware@0.5.2 @vafast/permission@0.1.3 @vafast/cors@0.1.5 \
    @vafast/request-id@0.1.2 @vafast/request-logger@0.5.0 @vafast/logger@0.2.11 \
    @vafast/rate-limit@0.0.12 @vafast/webhook@0.1.8
  node --test installed.mjs
  bun test ./installed.mjs
)
```

旧版组合将 cors、request-id、logger 分别替换为 0.1.3、0.1.1、0.2.10。Query 和 Cookie 的等价性断言由 Vitest 执行，计时结果独立见 `npm run bench`。

候选中间件额外检查默认 IP 策略、日志上报、Webhook 签名和无 Node 环境，见[运行方法和验证结果](./ecosystem/README.md)。

## 测试规范

### 单元测试

单元测试应该：
1. 测试单一功能
2. 不依赖外部服务
3. 快速执行

```typescript
import { describe, it, expect } from "vitest";
import { Server } from "../../src/server";

describe("Server", () => {
  describe("基本路由", () => {
    it("应该处理根路径", async () => {
      const server = new Server([
        {
          method: "GET",
          path: "/",
          handler: () => new Response("Hello"),
        },
      ]);

      const req = new Request("http://localhost/");
      const res = await server.fetch(req);

      expect(res.status).toBe(200);
      expect(await res.text()).toBe("Hello");
    });
  });
});
```

### 使用测试工具

```typescript
import {
  createTestServer,
  createTestRequest,
  parseJsonResponse,
} from "../utils/test-helpers";

describe("API 测试", () => {
  it("应该创建用户", async () => {
    const server = createTestServer([
      {
        method: "POST",
        path: "/users",
        handler: () => new Response(JSON.stringify({ id: 1 })),
      },
    ]);

    const req = createTestRequest("/users", {
      method: "POST",
      body: { name: "Test" },
    });

    const res = await server.fetch(req);
    const { status, data } = await parseJsonResponse(res);

    expect(status).toBe(200);
    expect(data.id).toBe(1);
  });
});
```

### 使用共享 Schema

```typescript
import { UserSchema, PaginationSchema } from "../fixtures/schemas";
import { createHandler } from "../../src/utils/create-handler";

const handler = createHandler(
  {
    body: UserSchema,
    query: PaginationSchema,
  },
  ({ body, query }) => {
    // ...
  },
);
```

## 测试覆盖

关键测试区域：

1. **路由器** (`unit/router/`)
   - Radix Tree 匹配
   - 静态/动态/通配符路由
   - 路由优先级

2. **服务器** (`unit/server/`)
   - 请求处理
   - 中间件执行
   - 错误处理

3. **处理器** (`core/`)
   - createHandler 类型推导
   - Schema 验证
   - 响应转换

4. **中间件** (`unit/middleware.test.ts`)
   - 执行顺序
   - 数据注入
   - 错误拦截
