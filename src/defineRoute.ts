import type { Method as HTTPMethod } from "./types";
import type { SSEMeta, SSEEventWithMeta } from "./utils/sse";
export type { SSEMeta, SSEEventWithMeta } from "./utils/sse";
import { stringResponse } from "./utils/small-response";
/**
 * 路由定义 - Schema 在路由级别定义，支持嵌套路由和中间件类型推断
 *
 * @example
 * ```typescript
 * // 定义带类型的中间件（函数式风格，通过 next 传递上下文）
 * const authMiddleware = defineMiddleware<{ user: User }>((req, next) => {
 *   const user = getUser(req)
 *   return next({ user })  // 通过 next 参数传递上下文
 * })
 *
 * // 路由自动推断中间件注入的类型
 * const routes = defineRoutes([
 *   defineRoute({
 *     path: '/api',
 *     middleware: [authMiddleware],
 *     children: [
 *       defineRoute({
 *         method: 'GET',
 *         path: '/profile',
 *         handler: ({ user }) => ({ name: user.name })  // ✅ user 有类型
 *       })
 *     ]
 *   })
 * ])
 * ```
 */

import type { TSchema, Static } from "@sinclair/typebox";
import { responseHandlers } from "./utils/response-handlers";
import { requestRegistry } from "./utils/route-registry";
import { coerceQueryValue } from "./utils/query-coercion";
import { parseRouteBody, parseQuery, parseHeaders, parseCookieHeader } from "./utils/parsers";
import { validateAllSchemas, precompileSchemas } from "./utils/validators/validators";
import { json } from "./utils/response";
import { isVafastError } from "./middleware";

// ============= SSE 事件类型（内联定义，避免循环依赖） =============

/** SSE 事件 */
export interface SSEEventType<T = unknown> {
  event?: string;
  data: T;
  id?: string;
  retry?: number;
}

/** SSE Generator 类型 */
export type SSEGeneratorType<TSchema extends RouteSchema = RouteSchema> = (
  ctx: HandlerContext<TSchema>
) => AsyncGenerator<SSEEventType<unknown>, void, unknown>;

// ============= Schema 类型 =============

/** 路由 Schema 配置 */
export interface RouteSchema {
  body?: TSchema;
  query?: TSchema;
  /** 显式启用 Query 数字、布尔值及数组转换，默认关闭。 */
  coerceQuery?: boolean;
  params?: TSchema;
  headers?: TSchema;
  cookies?: TSchema;
  /** 响应类型 schema（用于类型同步，运行时不做校验） */
  response?: TSchema;
}

/** 从 Schema 推断类型 */
type InferSchemaType<T extends RouteSchema> = {
  body: T["body"] extends TSchema ? Static<T["body"]> : unknown;
  query: T["query"] extends TSchema ? Static<T["query"]> : Record<string, string>;
  params: T["params"] extends TSchema ? Static<T["params"]> : Record<string, string>;
  headers: T["headers"] extends TSchema ? Static<T["headers"]> : Record<string, string>;
  cookies: T["cookies"] extends TSchema ? Static<T["cookies"]> : Record<string, string>;
};

// ============= 中间件类型系统 =============

/** 带类型标记的中间件 */
export interface TypedMiddleware<TContext extends object = object> {
  (req: Request, next: (ctx?: TContext) => Promise<Response>): Response | Promise<Response>;
  /** 类型标记（仅编译时使用） */
  __context?: TContext;
}

/** 普通中间件（无类型注入） */
type PlainMiddleware = (req: Request, next: () => Promise<Response>) => Response | Promise<Response>;

/** 任意中间件类型 */
type AnyMiddleware = TypedMiddleware<object> | PlainMiddleware;

/** 从中间件提取上下文类型 */
type ExtractMiddlewareContext<T> = T extends TypedMiddleware<infer C> ? C : object;

/** 合并中间件数组的上下文类型 */
type MergeMiddlewareContexts<T extends readonly unknown[]> =
  T extends readonly [infer First, ...infer Rest]
  ? ExtractMiddlewareContext<First> & MergeMiddlewareContexts<Rest>
  : object;

// ============= Handler 上下文 =============

/** Handler 上下文（包含 schema 推断） */
export interface HandlerContext<TSchema extends RouteSchema = RouteSchema> {
  req: Request;
  body: InferSchemaType<TSchema>["body"];
  query: InferSchemaType<TSchema>["query"];
  params: InferSchemaType<TSchema>["params"];
  headers: InferSchemaType<TSchema>["headers"];
  cookies: InferSchemaType<TSchema>["cookies"];
}

/** Handler 上下文（带中间件注入的额外类型） */
type HandlerContextWithExtra<TSchema extends RouteSchema, TExtra> =
  HandlerContext<TSchema> & Omit<TExtra, keyof HandlerContext | "locals"> & {
    readonly locals: Readonly<TExtra>;
  };

// ============= 路由配置类型 =============

/** Handler 上下文类型（带中间件扩展） */
type HandlerCtx<TSchema extends RouteSchema, TMiddleware extends readonly AnyMiddleware[]> =
  HandlerContextWithExtra<TSchema, MergeMiddlewareContexts<TMiddleware>>;

/** 普通 Handler 类型 */
type NormalHandler<TSchema extends RouteSchema, TReturn, TMiddleware extends readonly AnyMiddleware[]> = (
  ctx: HandlerCtx<TSchema, TMiddleware>
) => TReturn | Promise<TReturn>;

/** SSE Generator Handler 类型（sse: true 时直接写 async function*） */
type SSEHandler<TSchema extends RouteSchema, TMiddleware extends readonly AnyMiddleware[]> = (
  ctx: HandlerCtx<TSchema, TMiddleware>
) => AsyncGenerator<SSEEventType<unknown>, void, unknown>;

/** 叶子路由配置（有 method 和 handler） */
export interface LeafRouteConfig<
  TMethod extends HTTPMethod = HTTPMethod,
  TPath extends string = string,
  TSchema extends RouteSchema = RouteSchema,
  TReturn = unknown,
  TMiddleware extends readonly AnyMiddleware[] = readonly AnyMiddleware[]
> {
  readonly method: TMethod;
  readonly path: TPath;
  readonly name?: string;
  readonly description?: string;
  readonly schema?: TSchema;
  /** 
   * 是否为 SSE 端点（显式声明，推荐）
   * 
   * 设置为 true 时，handler 应返回 AsyncGenerator：
   * ```typescript
   * sse: true,
   * handler: async function* (ctx) { yield { data: ... } }
   * ```
   */
  readonly sse?: boolean;
  /** 
   * Handler 支持两种写法：
   * 1. 普通函数: `async (ctx) => { return result }`
   * 2. SSE Generator（需配合 sse: true）: `async function* (ctx) { yield { data: ... } }`
   */
  readonly handler: NormalHandler<TSchema, TReturn, TMiddleware> | SSEHandler<TSchema, TMiddleware>;
  readonly middleware?: TMiddleware;
  readonly docs?: {
    tags?: string[];
    security?: unknown[];
    responses?: Record<string, unknown>;
  };
}

/** 嵌套路由配置（有 children，无 method 和 handler） */
export interface NestedRouteConfig<
  TPath extends string = string,
  TMiddleware extends readonly AnyMiddleware[] = readonly AnyMiddleware[]
> {
  readonly path: TPath;
  readonly name?: string;
  readonly description?: string;
  readonly middleware?: TMiddleware;
  readonly children: ReadonlyArray<RouteConfigResult>;
}

/** defineRoute 返回的类型 */
type RouteConfigResult =
  | LeafRouteConfig<HTTPMethod, string, RouteSchema, unknown, readonly AnyMiddleware[]>
  | NestedRouteConfig<string, readonly AnyMiddleware[]>;

/** 处理后的扁平路由 */
export interface ProcessedRoute {
  method: HTTPMethod;
  path: string;
  name?: string;
  description?: string;
  schema?: RouteSchema;
  /** 是否为 SSE 端点 */
  sse?: boolean;
  handler: (req: Request) => Promise<Response>;
  middleware?: readonly AnyMiddleware[];
  docs?: {
    tags?: string[];
    security?: unknown[];
    responses?: Record<string, unknown>;
  };
  /** 允许任意扩展（兼容 Route 类型） */
  [key: string]: unknown;
}

/** Route 类型别名（便于用户使用） */
export type Route = ProcessedRoute;

// ============= defineMiddleware =============

/**
 * 定义带类型的中间件（函数式风格）
 *
 * 通过 next() 参数传递上下文，更符合函数式编程风格
 *
 * @example
 * ```typescript
 * type AuthContext = { user: { id: string; name: string } }
 *
 * const authMiddleware = defineMiddleware<AuthContext>((req, next) => {
 *   const user = getUserFromToken(req)
 *   return next({ user })  // 通过 next 传递上下文
 * })
 * ```
 */
export function defineMiddleware<TContext extends object = object>(
  handler: (
    req: Request,
    next: (ctx?: TContext) => Promise<Response>
  ) => Promise<Response>
): TypedMiddleware<TContext> {
  // 包装成标准中间件签名
  const middleware = ((req: Request, originalNext: () => Promise<Response>) => {
    // 包装 next，接收上下文参数并存储到 req.__locals
    let called = false;
    const nextWithContext = (ctx?: TContext): Promise<Response> => {
      // Reject before a second call can overwrite the first request context.
      if (called) return Promise.reject(new Error("next() called multiple times"));
      called = true;
      if (ctx) {
        const target = req as unknown as { __locals?: object };
        target.__locals = { ...(target.__locals || {}), ...ctx };
      }
      return originalNext();
    };
    return handler(req, nextWithContext);
  }) as TypedMiddleware<TContext>;

  return middleware;
}

// ============= 响应处理 =============

/** 自动转换返回值为 Response */
function autoResponse(result: unknown): Response {
  if (result instanceof Response) return result;
  if (result === null || result === undefined) return new Response(null, { status: 204 });
  if (typeof result === "string" || typeof result === "number" || typeof result === "boolean") {
    return stringResponse(String(result), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (typeof result === "object") {
    const obj = result as Record<string, unknown>;
    if ("data" in obj && ("status" in obj || "headers" in obj)) {
      const { data, status = 200, headers } = obj;
      if (data === null || data === undefined) {
        return new Response(null, { status: status === 200 ? 204 : (status as number), headers: headers as HeadersInit });
      }
      return json(data, status as number, headers as HeadersInit | undefined);
    }
    return json(result);
  }
  return new Response(null, { status: 204 });
}

// Keep the original request even if the handler replaces ctx.req. Shared
// accessors avoid a closure per request and can cache reads on frozen contexts.
const queryInput = Symbol("queryInput");
type QueryContext = { [queryInput]: { req: Request; value?: unknown } };
const deferredQuery = {
  enumerable: true,
  configurable: true,
  get(this: QueryContext) {
    const input = this[queryInput];
    if (!Object.hasOwn(input, "value")) input.value = parseQuery(input.req);
    return input.value;
  },
  set(this: QueryContext, value: unknown) {
    if (Object.isFrozen(this)) throw new TypeError("Cannot assign to frozen query");
    this[queryInput].value = value;
  },
};

/** 普通路由和 SSE 共用同一套输入解析、校验和响应转换。 */
function wrapHandler<TSchema extends RouteSchema>(
  schema: TSchema | undefined,
  userHandler: (ctx: HandlerContext<TSchema>) => unknown | Promise<unknown>
): (req: Request) => Promise<Response> {
  if (schema) precompileSchemas(schema);

  const handle = async (req: Request): Promise<Response> => {
    const locals = (req as Request & { __locals?: Record<string, unknown> }).__locals;
    const headers = parseHeaders(req);
    const cookies = parseCookieHeader(headers.cookie);
    const params = ((req as unknown as Record<string, unknown>).params as Record<string, string>) || {};

    let body: unknown = undefined;
    // 中间件消费原始请求后可显式移交 body，仍须在交给 handler 前校验。
    if (locals && Object.hasOwn(locals, "body") && req.bodyUsed) {
      body = locals.body;
    } else if (req.method !== "GET" && req.method !== "HEAD" && !req.bodyUsed) {
      body = await parseRouteBody(req, headers["content-type"]);
    }

    const data = { req, body, query: {} as unknown, params, headers, cookies, locals: locals ?? {} };
    const ctx = locals ? { ...locals, ...data } : data;
    if (schema?.query) {
      const raw = parseQuery(req);
      ctx.query = schema.coerceQuery ? coerceQueryValue(schema.query, raw) : raw;
    } else if (req.url.includes("?")) {
      Object.defineProperty(ctx, queryInput, { value: { req } });
      Object.defineProperty(ctx, "query", deferredQuery);
    }
    if (schema) validateAllSchemas(schema, ctx);

    const result = userHandler(ctx as HandlerContext<TSchema>);
    // 同步返回的常规值直接序列化，Promise 和自定义 thenable 仍按标准等待。
    if (result !== null && (typeof result === "object" || typeof result === "function") && "then" in result) {
      return autoResponse(await result);
    }
    return autoResponse(result);
  };
  responseHandlers.add(handle);
  return handle;
}

/**
 * SSE Handler 函数类型
 * 
 * SSE handler 与普通 handler 使用统一的上下文模型，接收完整的 HandlerContext。
 * 框架自动完成：body 解析、schema 验证、中间件上下文注入。
 * SSE handler 只需关注流式响应逻辑，返回 SSE Stream Response。
 */
type SSEHandlerFn<TSchema extends RouteSchema = RouteSchema> = 
  (ctx: HandlerContext<TSchema>) => Promise<Response>;

/**
 * 创建带元数据的 SSE 事件
 * 
 * @example
 * // 设置事件名称
 * yield sse({ event: 'status' }, { ready: true })
 * 
 * // 设置 ID（支持断线重连）
 * yield sse({ event: 'update', id: '42' }, { value: 1 })
 * 
 * // 设置重试间隔
 * yield sse({ retry: 5000 }, 'reconnect hint')
 */
export function sse<T>(meta: SSEMeta, data: T): SSEEventWithMeta<T> {
  return { __sse__: meta, data };
}

/**
 * 检查是否是带元数据的 SSE 事件
 */
function isSSEEventWithMeta(event: unknown): event is SSEEventWithMeta {
  return (
    event !== null &&
    typeof event === 'object' &&
    '__sse__' in event &&
    'data' in event
  );
}

/**
 * 格式化 SSE 事件为字符串
 * 
 * 支持两种用法：
 * 1. 简单模式（推荐）：yield anyData → 自动包装为 data
 * 2. 高级模式：yield { __sse__: { event, id, retry }, data } → 完整 SSE 控制
 */
function formatSSEEvent(event: unknown): string {
  const lines: string[] = [];
  let data: unknown;

  if (isSSEEventWithMeta(event)) {
    // 高级模式：用户提供了 SSE 元数据
    const meta = event.__sse__;
    if (meta.id !== undefined) lines.push(`id: ${meta.id}`);
    if (meta.event !== undefined) lines.push(`event: ${meta.event}`);
    if (meta.retry !== undefined) lines.push(`retry: ${meta.retry}`);
    data = event.data;
  } else {
    // 简单模式：直接把 event 作为 data
    data = event;
  }
  
  const dataStr = typeof data === 'string' ? data : JSON.stringify(data);
  for (const line of dataStr.split('\n')) {
    lines.push(`data: ${line}`);
  }
  return lines.join('\n') + '\n\n';
}

/**
 * 将 AsyncGenerator 包装为 SSE Handler
 * 
 * 支持用户直接写 `async function* (ctx) { yield anyData }` 
 * 数据会自动包装为 SSE data 字段发送
 */
function wrapGeneratorToSSEHandler<TSchema extends RouteSchema>(
  generator: (ctx: HandlerContext<TSchema>) => AsyncGenerator<unknown, void, unknown>
): SSEHandlerFn<TSchema> {
  return async (ctx: HandlerContext<TSchema>): Promise<Response> => {
    const iterator = generator(ctx);
    // 流的下一次 pull / cancel 可能由另一个异步上下文发起。
    const registry = requestRegistry.getStore();
    const read = () => iterator.next();
    const close = () => iterator.return();
    const finish = () => registry ? requestRegistry.run(registry, close) : close();
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const event = await (registry ? requestRegistry.run(registry, read) : read());
          if (cancelled) return;
          if (event.done) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(formatSSEEvent(event.value)));
        } catch (error) {
          if (cancelled) return;
          const expose = isVafastError(error) && error.expose;
          if (!expose) console.error("SSE handler failed:", error);
          const message = expose ? error.message : "出现了一些问题";
          controller.enqueue(encoder.encode(formatSSEEvent(sse({ event: "error" }, { error: message }))));
          controller.close();
          // 序列化失败时生成器可能仍停在 yield。
          await finish();
        }
      },
      async cancel() {
        cancelled = true;
        await finish();
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      }
    });
  };
}

// ============= 判断路由类型 =============

/** 判断是否为叶子路由 */
function isLeafRoute(route: RouteConfigResult): route is LeafRouteConfig {
  return "method" in route && "handler" in route;
}

/** 判断是否为嵌套路由 */
function isNestedRoute(route: RouteConfigResult): route is NestedRouteConfig {
  return "children" in route;
}

// ============= defineRoute 函数（支持重载） =============

/**
 * 定义叶子路由（有 method 和 handler），支持中间件类型推断和显式上下文类型
 *
 * @example
 * ```typescript
 * // 方式1：通过中间件自动推断上下文
 * defineRoute({
 *   method: 'GET',
 *   path: '/profile',
 *   middleware: [authMiddleware],
 *   handler: ({ user }) => { ... }  // user 来自 authMiddleware
 * })
 *
 * // 方式2：显式声明上下文类型（用于父级中间件注入的场景）
 * defineRoute({
 *   method: 'GET',
 *   path: '/profile',
 *   context: {} as { userInfo: UserInfo },
 *   handler: ({ userInfo }) => { ... }  // userInfo 有类型
 * })
 * ```
 */
export function defineRoute<
  const TSchema extends RouteSchema,
  TReturn,
  const TMiddleware extends readonly AnyMiddleware[],
  TContext extends object = object,
  TMethod extends HTTPMethod = HTTPMethod,
  TPath extends string = string
>(config: {
  readonly method: TMethod;
  readonly path: TPath;
  readonly name?: string;
  readonly description?: string;
  readonly schema?: TSchema;
  /** 是否为 SSE 端点，设置为 true 时 handler 应返回 AsyncGenerator */
  readonly sse?: boolean;
  /** 显式声明上下文类型（用于父级中间件注入的场景） */
  readonly context?: TContext;
  readonly handler: (
    ctx: HandlerContextWithExtra<TSchema, TContext & MergeMiddlewareContexts<TMiddleware>>
  ) => TReturn | Promise<TReturn> | AsyncGenerator<SSEEventType<unknown>, void, unknown>;
  readonly middleware?: TMiddleware;
  readonly docs?: {
    tags?: string[];
    security?: unknown[];
    responses?: Record<string, unknown>;
  };
}): LeafRouteConfig<TMethod, TPath, TSchema, TReturn, TMiddleware>;

/**
 * 定义嵌套路由（有 children），支持中间件类型推断
 */
export function defineRoute<
  const TMiddleware extends readonly AnyMiddleware[],
  TPath extends string = string
>(config: {
  readonly path: TPath;
  readonly name?: string;
  readonly description?: string;
  readonly middleware?: TMiddleware;
  readonly children: ReadonlyArray<RouteConfigResult>;
}): NestedRouteConfig<TPath, TMiddleware>;

/**
 * defineRoute 实现
 */
export function defineRoute(config: object): RouteConfigResult {
  return config as RouteConfigResult;
}

// ============= withContext 工厂函数 =============

/**
 * 创建带预设上下文类型的路由定义器
 *
 * 用于父级中间件注入上下文的场景，定义一次，多处复用
 *
 * @example
 * ```typescript
 * // 1. 在 middleware/index.ts 中定义
 * export const defineAuthRoute = withContext<{ userInfo: UserInfo }>()
 *
 * // 2. 在路由文件中使用
 * defineAuthRoute({
 *   method: 'GET',
 *   path: '/profile',
 *   handler: ({ userInfo }) => {
 *     // userInfo 自动有类型！
 *     return { id: userInfo.id }
 *   }
 * })
 * ```
 */
/**
 * 带扩展类型的路由定义器
 *
 * @typeParam TContext - Handler 上下文类型（如 { userInfo: UserInfo }）
 * @typeParam TExtensions - 路由扩展字段类型（如 { webhook?: boolean }）
 *
 * @example
 * ```typescript
 * // 定义扩展类型
 * interface WebhookExtension {
 *   webhook?: boolean | { eventKey?: string }
 * }
 *
 * // 使用扩展
 * const defineRoute = withContext<MyContext, WebhookExtension>()
 * defineRoute({
 *   method: 'POST',
 *   path: '/create',
 *   webhook: true,  // TypeScript 严格检查
 *   handler: ...
 * })
 * ```
 */
/** withContext Handler 上下文类型 */
type WithContextHandlerCtx<TSchema extends RouteSchema, TContext extends object, TMiddleware extends readonly AnyMiddleware[]> =
  HandlerContextWithExtra<TSchema, TContext & MergeMiddlewareContexts<TMiddleware>>;

/** withContext 支持的 Handler 类型（普通函数 + SSE Generator） */
type WithContextHandler<TSchema extends RouteSchema, TContext extends object, TMiddleware extends readonly AnyMiddleware[], TReturn> =
  (ctx: WithContextHandlerCtx<TSchema, TContext, TMiddleware>) =>
    TReturn | Promise<TReturn> | AsyncGenerator<SSEEventType<unknown>, void, unknown>;

export function withContext<
  TContext extends object,
  TExtensions extends object = object
>() {
  return <
    const TSchema extends RouteSchema,
    TReturn,
    const TMiddleware extends readonly AnyMiddleware[],
    TMethod extends HTTPMethod = HTTPMethod,
    TPath extends string = string
  >(config: {
    readonly method: TMethod;
    readonly path: TPath;
    readonly name?: string;
    readonly description?: string;
    readonly schema?: TSchema;
    /** 
     * 是否为 SSE 端点
     * 设置为 true 时，handler 应返回 AsyncGenerator
     */
    readonly sse?: boolean;
    /** Handler 支持两种写法：普通函数 或 SSE Generator（需配合 sse: true） */
    readonly handler: WithContextHandler<TSchema, TContext, TMiddleware, TReturn>;
    readonly middleware?: TMiddleware;
    readonly docs?: {
      tags?: string[];
      security?: unknown[];
      responses?: Record<string, unknown>;
    };
  } & TExtensions): LeafRouteConfig<TMethod, TPath, TSchema, TReturn, TMiddleware> => {
    return config as unknown as LeafRouteConfig<TMethod, TPath, TSchema, TReturn, TMiddleware>;
  };
}

// ============= 扁平化嵌套路由 =============

/** 父级路由信息 */
interface ParentRouteInfo {
  /** 父级路由路径 */
  path: string;
  /** 父级路由名称 */
  name?: string;
  /** 父级路由描述 */
  description?: string;
}

/**
 * 递归扁平化路由，合并路径和中间件
 */
function flattenRoutes(
  routes: ReadonlyArray<RouteConfigResult>,
  parentPath: string = "",
  parentMiddleware: readonly AnyMiddleware[] = [],
  parent?: ParentRouteInfo
): ProcessedRoute[] {
  const result: ProcessedRoute[] = [];

  for (const route of routes) {
    const fullPath = parentPath + route.path;
    const mergedMiddleware = [...parentMiddleware, ...(route.middleware || [])];

    if (isLeafRoute(route)) {
      // SSE 检测：只通过显式 sse: true 声明
      const routeWithSSE = route as typeof route & { sse?: boolean };
      const isSSE = routeWithSSE.sse === true;
      
      // 基础属性
      const processed: ProcessedRoute = {
        method: route.method,
        path: fullPath,
        name: route.name,
        description: route.description,
        schema: route.schema,
        sse: isSSE || undefined,  // SSE 标记
        handler: isSSE 
          ? wrapHandler(route.schema, wrapGeneratorToSSEHandler(route.handler as (ctx: HandlerContext<RouteSchema>) => AsyncGenerator<SSEEventType<unknown>, void, unknown>))
          : wrapHandler(route.schema, route.handler as (ctx: HandlerContext<RouteSchema>) => unknown),
        middleware: mergedMiddleware.length > 0 ? mergedMiddleware : undefined,
        docs: route.docs,
      };
      
      // 添加父级路由信息
      if (parent) {
        processed.parent = parent;
      }
      // 复制扩展属性（如 webhook, permission 等）
      const knownKeys = ['method', 'path', 'name', 'description', 'schema', 'handler', 'middleware', 'docs'];
      for (const key of Object.keys(route)) {
        if (!knownKeys.includes(key)) {
          processed[key] = (route as unknown as Record<string, unknown>)[key];
        }
      }
      result.push(processed);
    } else if (isNestedRoute(route)) {
      // 传递当前路由信息作为子路由的 parent
      const currentParent: ParentRouteInfo = {
        path: fullPath,
        name: route.name,
        description: route.description,
      };
      result.push(...flattenRoutes(route.children, fullPath, mergedMiddleware, currentParent));
    }
  }

  return result;
}

// ============= defineRoutes 函数 =============

/** 带原始类型信息的路由数组 */
export type RoutesWithSource<T extends readonly RouteConfigResult[]> = ProcessedRoute[] & { __source: T };

/**
 * 定义路由数组，支持嵌套路由
 *
 * 使用 `const T` 泛型自动保留字面量类型，无需手动添加 `as const`
 *
 * @example
 * ```typescript
 * const routes = defineRoutes([
 *   defineRoute({ method: 'GET', path: '/users', handler: ... }),
 *   defineRoute({ method: 'POST', path: '/users', handler: ... }),
 * ])
 *
 * // 类型推断自动工作，无需 as const
 * type Api = InferEden<typeof routes>
 * ```
 */
export function defineRoutes<const T extends readonly RouteConfigResult[]>(
  routes: T
): RoutesWithSource<T> {
  const processed = flattenRoutes(routes);
  // 附加原始类型信息（仅用于类型推断，运行时不使用）
  return Object.assign(processed, { __source: routes }) as RoutesWithSource<T>;
}

// ============= 用于 API Client 的类型推断 =============

/** 可推断的路由类型（供 vafast-api-client 使用） */
export type InferableRoute<
  TMethod extends string = string,
  TPath extends string = string,
  TReturn = unknown,
  TSchema extends RouteSchema = RouteSchema
> = {
  readonly method: TMethod;
  readonly path: TPath;
  readonly name?: string;
  readonly description?: string;
  readonly schema?: TSchema;
  readonly handler: {
    __returnType: TReturn;
    __schema: TSchema;
  };
  readonly middleware?: ReadonlyArray<AnyMiddleware>;
};
