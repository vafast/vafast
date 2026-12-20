# 核心和中间件兼容性验证

2026-12-21 本地候选构建，未发布。运行时为 Node 22.24.0、24.22.2、26.15.1 和 Bun 1.5.0。

## 分块超限回归

使用 request-logger 的服务应配套更新核心和日志插件。新增的 scoped.mjs 联测使用真实分块 HTTP 请求验证上限为 6 字节时，7 字节请求只记录 413，正文为空，后续鉴权调用次数为零。下方历史统计对应首次本地候选构建。

## 升级顺序

1. 先升级核心。两套已安装的插件组合均通过 [installed.mjs](installed.mjs)，包含 64 个并发请求、两个同路径应用、权限、日志、Webhook、预检及限流。重新检查动态路径与尾斜杠的权限策略。
2. 更新 permission、request-logger 和 webhook，按请求选择注册表。权限注册表不可用时会中止处理。未声明权限的路由沿用原行为。Workers 查询目录时把 req 作为最后一个参数传入。动态权限和事件建议显式命名。
3. 更新 rate-limit 并核对入口的可信代理配置。默认限流、请求日志和 Webhook 优先使用 req.ip。没有该属性的原始 Fetch 请求保留各自的请求头回退。在没有可靠来源地址的环境用自定义 generator。
4. auth-middleware 和 logger 的调整用于无 Node 全局对象或受限环境。CORS 和 request-id 无需改动。Webhook 为保持同步签名使用 @noble/hashes，依赖声明要求 Node 20.19 以上。Workers 异步上报和手动投递可用 waitUntil 绑定任务。

旧核心 0.8.3 和 0.8.5 的临时端口需要从 server.address().port 读取。用该方式在 Node 26 和 Bun 上复测，两套旧核心分别搭配业务现有插件及新插件，installed.mjs 都有相同的三项失败。路径别名没有执行权限声明，动态路径的日志和事件不符合预期，多应用同路径时授权结果不正确。仅升级插件不能解决这些问题。新核心配合新旧插件都通过这五项测试。

## 验证范围

| 范围 | 结果 |
| --- | --- |
| 核心 | 每个运行时 589 项 Vitest 和 53 项安装包检查通过。安装包检查中 35 项在仓库内，18 项来自本地补充脚本 |
| 八个插件 | 全部通过构建和类型检查。Node 26 与 Bun 各 252 项单元测试通过 |
| 安装包联测 | 每个运行时两组已有插件各 5 项，新插件 5 项加 4 项。额外覆盖两种 trustProxy 配置、原始请求回退和 UTF-8 签名 |
| 边缘运行时 | 本地 workerd 关闭 Node 兼容，Vercel EdgeVM 和 Deno 2.9.9，三者均通过核心 11 项 Fetch 检查和八插件打包联测。未测试云端部署 |
| 业务项目 | 18 个 TypeScript 编译器文件覆盖对比，4 个项目副本运行 tsc。12 个项目无错误，10 个项目已有错误。未新增报错位置和错误码。log-server 原有 userInfo 缺失诊断中的类型展开文字变化 |
| 路由 | 1,818 处静态声明未发现变化，13 个冲突场景、26 个 HTTP 探针通过。Node 和 Bun 各对照 42,000 个方法与路径组合，处理函数及参数一致。另有 3,029 次路径的允许方法集合得到纠正 |

以上未调用生产身份服务、日志服务或 Webhook 地址。类型对比不能替代线上代理、生产鉴权和真实业务端到端验证。

## 本地复测

在核心仓库根目录执行。各插件源码与核心仓库位于同级目录，依赖已经安装。使用打包产物统一解析 vafast，避免插件引用第二份注册表。

```sh
set -e
out=$(mktemp -d)
for dir in . ../vafast-{auth-middleware,cors,logger,permission,rate-limit,request-id,request-logger,webhook}
do
  (cd "$dir" && npm run build && npm pack --ignore-scripts --pack-destination "$out")
done
cp tests/ecosystem/*.mjs "$out/"
cd "$out"
echo '{"private":true,"type":"module"}' > package.json
npm install --ignore-scripts --no-audit --no-fund ./*.tgz
node installed.mjs
node scoped.mjs
bun test ./installed.mjs ./scoped.mjs
```

[worker.mjs](worker.mjs) 是本地边缘运行时测试入口。用 esbuild 的 browser 平台和目标条件 workerd、edge-light 或 deno 打包，启用 browser 字段让 Pino 选择 Web 版本。对入口执行 fetch，校验两个应用分别返回自身的权限和事件、不同身份返回 403、事件列表为 items.a 与 items.b、任务数为 2、跨域来源为 https://client.test。最后一项与 Node 的 createHmac('sha256', 'key').update('你好').digest('hex') 对照。Deno 测的是打包产物，核心另行做了直接导入和 HTTP 测试。

## 本轮短时对照

将本轮修改前的本地构建与修改后的构建复制到相同目录，逐轮重启单个服务进程。Apple M6，macOS arm64，wrk 两线程、32 个长连接，预热 2 秒再测 2 秒，每组各三轮，交替起测版本。固定 JSON 返回同一对象内容，动态路径通过四层 defineMiddleware，每层调用一次 next(ctx)，另检查每层都能返回 403。下表分别取三轮中位数。RSS 只统计服务进程。见[逐轮数据](phase2.csv)。

| 运行时 | 场景 | 请求/秒，修改前 → 修改后 | 变化 | RSS MiB，修改前 → 修改后 |
| --- | --- | ---: | ---: | ---: |
| node | 固定 JSON | 132,122 → 131,852 | -0.20% | 112.7 → 112.1 |
| node | 四层中间件 | 107,279 → 110,069 | +2.60% | 121.3 → 121.4 |
| bun | 固定 JSON | 203,670 → 201,912 | -0.86% | 59.0 → 57.5 |
| bun | 四层中间件 | 162,006 → 165,539 | +2.18% | 57.7 → 57.7 |

仅用于排查明显回退。轮次少，后台负载未完全控制，不能据此认定稳定提速或推断长时间内存表现。
