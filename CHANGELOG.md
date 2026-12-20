# 变更日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/) 规范。

## [0.9.0] - 2026-12-21

### 上传与可信代理

- 定长请求超限时，Node 允许 HTTP 层处理剩余上传，减少 413 发送期间的连接中断。Bun 原生服务关闭被拒绝的连接，以免影响服务退出。
- 分块上传超限时，Node 在未设置请求超时的情况下也会取消请求信号。启用请求日志的服务请配套升级 request-logger，防止超限后继续鉴权。
- trustProxy 严格校验 IPv4 CIDR，非法网段不再匹配。`0.0.0.0/0` 会信任所有 IPv4 地址，升级前请核对配置。

### HTTP 性能与兼容性

- 为 `vafast` 和 `vafast/mod` 添加 Bun 和 Node 条件导出。Node 入口不再导入 Bun HTTP 适配器，保留同步 API 和默认入口。
- 增加 `vafast/web` 和边缘运行时条件导出。标准 Fetch 入口独立于 Node 和 Bun，支持无动态代码生成的校验和按请求读取路由元数据。
- 统一的 `serve()` 在 Bun 上自动使用原生服务。Node 专有的连接超时和底层监听事件保留 Node HTTP 适配器，详见 README。
- 为静态路径及末尾单参数路由增加索引，保留路径优先、动态注册、预检和原始参数语义。
- Node 小文本和 JSON 优化了响应写入，保留流式背压和多值 Cookie。
- HTTP 性能工作流比较当前构建和基准构建的吞吐及驻留内存。

### 请求隔离与监控

- `defineMiddleware` 重复调用 `next(ctx)` 时在写入上下文前拒绝，首次传入的身份信息保持不变。重复分发请求会复制 `ips` 数组。
- 监控回调同步抛错或异步失败会记录异常，原响应和另一个回调仍可正常完成。累计指标及常用时间窗口独立于明细容量，详见 [监控口径](./README.md#monitoring-retention)。
- Node 与 Bun 共用客户端地址解析和默认请求体上限。合并路径辅助函数、校验位置列表、HTTP 方法和 SSE 类型定义。

### 升级提示

- Node 和 Bun 请求内的 `getRoute` 按匹配模板补查路由声明，带参数或额外斜杠的 URL 也会执行原有权限、日志和 Webhook 配置。请检查依赖这些声明的业务，动态权限和事件建议显式命名。
- 路由注册时固定中间件数组。更换鉴权规则需要重新注册，自动 OPTIONS 同步使用新规则。
- 重复分发同一个 Request 会克隆并隔离上下文。显式传给 `getRouteRegistry(req)` 的请求必须有唯一归属，Web 也可用 `registry.resolve(method, pathname)` 查询匹配模板。
- `serve` 读取分块请求时执行 `bodyLimit`，超限返回 413。配置的请求超时会触发 `req.signal`。
- 监控默认按模板聚合并限制路径数，按原始路径统计可设置 `groupByRoute: false`。
- 请求内注册表与接口文档按 Server 隔离，新增 `app.getApiSpec()` 供请求外使用。
- 中间件同名字段通过 `ctx.locals` 获取。中间件移交的已消费请求体也需要通过 schema 校验。
- 新增按路由开启的 `schema.coerceQuery`，默认关闭。

- 继续按完整路径优先匹配。修复静态分支只匹配前缀时，405 和自动 OPTIONS 错误返回 404 的问题。
- 非空且损坏的 JSON 返回 400。空请求体处理和 schema 校验失败的 422 响应格式保持不变。
- HTTP 和 SSE 默认隐藏未公开的异常消息。全局中间件抛出的业务错误保留 HTTP 状态及业务码。

### 修复与性能

- Node 适配器在请求到达时记录客户端地址。未启用代理信任时，首次读取 `req.ips` 才创建数组，同一请求重复读取返回同一数组。显式代理配置和 `req.ip` 的取值规则保持不变。

- 关闭前钩子耗时计入优雅关闭超时，钩子失败仍关闭监听。Bun 延迟添加升级处理器时只通知一次 listening。
- `getPathStats(path, method?)` 支持按方法查询，具体 URL 会合并同一路径下不同参数名的统计。

- 监控包装后的路由替换即时生效，路由元数据中的中间件列表是只读快照。
- 自动 OPTIONS 沿用匹配路径下首个允许方法的中间件。单次 `addRoute` 更新所属实例，保留原有默认实例。
- 格式损坏的 multipart 表单返回 400。未声明 query 校验时，首次读取 `ctx.query` 才解析查询字符串。
- Bun 统一通过 Fetch 处理器分发路由。Node 单次遍历写入响应头，保留多个 Set-Cookie。

- `getApiSpec([])` 返回空列表，支持直接用作严格类型的 handler。新增、覆盖路由同步更新注册表，路由列表保留各方法的参数名。
- 405 和 OPTIONS 使用与请求一致的路径回溯。响应工具接收完整的 HeadersInit。
- `shutdown()` 等待活动请求完成。SSE 根据消费进度生成事件，断连后取消读取，HTTP 适配器通过 `req.signal` 通知上游。
- 路由注册时在树中检测冲突，移除全量两两比较。预先组合匹配路由的中间件，调用 `use` 后刷新。

### 变更
- **SSE** — 移除 `createSSEHandler` 公开 API；使用 `sse: true` + `handler: async function*`（框架内部自动包装）

## [0.5.17] - 2026-01-22

### 改进
- 🔧 **SSEHandler 类型优化** - 使用泛型擦除技术解决类型推断问题
  - `createSSEHandler` 内部保留完整类型检查
  - 返回类型简化为 `SSEHandler<RouteSchema>`，避免复杂类型传播
  - 使用 SSE handler 的 `defineRoutes` 不再需要显式类型注解
  - 新增类型兼容性测试用例
  - 更新 SSE 文档，添加类型说明

## [0.5.16] - 2026-01-22

### 新增
- 🆕 **Route 类型别名** - 添加 `Route` 作为 `ProcessedRoute` 的友好别名

## [0.5.6] - 2026-01-22

### 改进
- 🔧 **createSSEHandler 兼容性增强** - 现在同时支持两种使用方式
  - 方式 1: 低层 API `route('GET', '/stream', createSSEHandler(...))`
  - 方式 2: 高层 API `defineRoute({ handler: createSSEHandler(...) })`
  - 自动检测参数类型（Request vs HandlerContext），无需手动适配
  - 完善测试用例覆盖两种调用方式
  - 新增 SSE 文档 `docs/sse.md`

## [0.5.5] - 2025-01-14

### 新增
- 🆕 **RouteRegistry 路由注册表** - 路由元信息收集与查询工具
  - `createRouteRegistry()` - 创建路由注册表
  - `server.getRoutesWithMeta()` - 获取完整路由元信息
  - Server 创建时自动设置全局 RouteRegistry
  - 支持按 method+path 查询、按分类筛选、自定义字段筛选
  - 适用于 API 文档生成、Webhook 事件注册、权限检查等场景
- 🆕 **全局路由访问函数** - Server 创建后可在任意位置访问路由信息
  - `getRouteRegistry()` - 获取全局 RouteRegistry 实例
  - `getRoute(method, path)` - 快速查询单个路由
  - `getAllRoutes()` - 获取所有路由
  - `filterRoutes(field)` - 筛选有特定字段的路由
  - `getRoutesByMethod(method)` - 按 HTTP 方法获取路由

### 改进
- Server 自动初始化全局 RouteRegistry，无需手动创建
- 优化路由注册表查询性能

## [未发布]

### 新增
- 新增超优化验证器系统
- 新增组件渲染支持 (Vue/React SSR)
- 新增嵌套路由系统
- 新增内置监控系统

### 改进
- 优化路由匹配算法
- 改进中间件组合系统
- 增强错误处理机制
- 提升类型安全性

### 修复
- 修复路由冲突检测问题
- 修复中间件执行顺序问题
- 修复内存泄漏问题

## [0.2.3] - 2025-12-31

### 修复
- 修复 CI 发布流程：使用 OIDC Trusted Publishing 发布到 npm，避免 token 过期/撤销导致发布失败

## [0.1.17] - 2024-12-19

### 新增
- 🚀 超高性能的Node.js Web框架
- 🔒 完整的TypeScript类型支持
- 🧩 灵活的中间件系统
- ✅ 内置Schema验证器
- 🎯 零依赖架构设计

### 特性
- 智能路由排序和冲突检测
- 扁平化嵌套路由支持
- 超优化验证器 (Ultra版本)
- 内置CORS、认证、速率限制中间件
- 支持动态路由和通配符
- 自动OPTIONS请求处理

### 性能
- 路由匹配性能优化
- 验证器内存池优化
- 中间件链优化
- 支持Bun运行时

## [0.1.0] - 2024-12-01

### 新增
- 初始版本发布
- 基础路由系统
- 简单中间件支持
- TypeScript支持

---

## 版本说明

- **主版本号**: 不兼容的API修改
- **次版本号**: 向下兼容的功能性新增
- **修订号**: 向下兼容的问题修正

## 贡献指南

如果您想为变更日志做出贡献，请：
1. 遵循现有的格式和风格
2. 在PR描述中说明变更内容
3. 确保变更描述清晰易懂
4. 使用emoji增加可读性

## 链接

- [完整发布历史](https://github.com/vafast/vafast/releases)
- [贡献指南](./docs/contributing/)
- [API文档](./docs/api/)
