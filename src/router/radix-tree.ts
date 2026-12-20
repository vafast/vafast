/**
 * Radix Tree 路由匹配器
 *
 * 高性能路由匹配实现，时间复杂度 O(k)，k 为路径段数
 *
 * 支持的路由模式:
 * - 静态路径: /users, /api/v1/health
 * - 动态参数: /users/:id, /posts/:postId/comments/:commentId
 * - 通配符: /files/*, /static/*filepath
 *
 * 特性:
 * - 同一位置支持不同参数名（如 /sessions/:id 和 /sessions/:sessionId/messages）
 * - 参数名冲突时会发出警告，但不影响功能
 */

import type { Handler, Middleware, Method } from "../types";

/** 预编译的处理器类型 */
type CompiledHandler = (req: Request) => Promise<Response>;

/** 路由处理信息 */
interface RouteHandler {
  pattern: string;
  handler: Handler;
  middleware: Middleware[];
  /** 预编译后的完整处理链（包含中间件） */
  compiled?: CompiledHandler;
  /** 该路由的参数名列表（按顺序） */
  paramNames: string[];
}

type RouteHandlers = Partial<Record<Method, RouteHandler>>;

/** Radix Tree 节点 */
interface RadixNode {
  path: string;
  children: Record<string, RadixNode>;
  paramChild?: RadixNode;
  wildcardChild?: RadixNode;
  /** 该位置的参数名（仅用于调试和警告） */
  paramName?: string;
  /** 只有完整注册的路径才有方法表，中间节点可继续回溯。 */
  handlers?: RouteHandlers;
}

/** 路由匹配结果 */
export interface MatchResult {
  handler: Handler;
  middleware: Middleware[];
  params: Record<string, string>;
  /** 预编译后的完整处理链 */
  compiled?: CompiledHandler;
}

/**
 * Radix Tree 路由器
 *
 * @example
 * ```typescript
 * const router = new RadixRouter();
 * router.register("GET", "/users/:id", handler);
 * const result = router.match("GET", "/users/123");
 * // result.params = { id: "123" }
 *
 * // 支持同一位置使用不同参数名
 * router.register("PUT", "/sessions/:id", updateHandler);
 * router.register("GET", "/sessions/:sessionId/messages", messagesHandler);
 * // PUT /sessions/123 → params = { id: "123" }
 * // GET /sessions/123/messages → params = { sessionId: "123" }
 * ```
 */
export class RadixRouter {
  private root: RadixNode;
  // Only index paths guaranteed to win under path-first matching. Values
  // point to live method tables so replacements and recompilation stay visible.
  private literals = new Map<string, RouteHandlers>();
  private terminalParams = new Map<string, RouteHandlers>();

  constructor() {
    this.root = this.createNode("");
  }

  private createNode(path: string): RadixNode {
    return {
      path,
      children: Object.create(null),
    };
  }

  /** 分割路径 */
  private splitPath(path: string): string[] {
    const parts: string[] = [];
    let start = 0;
    while (start < path.length) {
      const end = path.indexOf("/", start);
      if (end === -1) {
        parts.push(path.slice(start));
        break;
      }
      if (end > start) parts.push(path.slice(start, end));
      start = end + 1;
    }
    return parts;
  }

  /** 编译器函数 - 用于预编译中间件链 */
  private compiler?: (
    middleware: Middleware[],
    handler: Handler,
  ) => CompiledHandler;

  /** 设置中间件编译器 */
  setCompiler(
    compiler: (middleware: Middleware[], handler: Handler) => CompiledHandler,
  ): void {
    this.compiler = compiler;
  }

  private globalMiddleware: Middleware[] = [];

  private compile(route: RouteHandler): void {
    if (this.compiler) {
      route.compiled = this.compiler(
        [...this.globalMiddleware, ...route.middleware],
        route.handler,
      );
    }
  }

  /** 注册路由，覆盖时返回旧的路径模式，供注册表更新。 */
  register(
    method: Method,
    pattern: string,
    handler: Handler,
    middleware: Middleware[] = [],
  ): string | undefined {
    const segments = this.splitPath(pattern);
    const paramNames: string[] = [];
    let node = this.root;

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const firstChar = segment[0];

      if (firstChar === ":") {
        // 动态参数节点
        const paramName = segment.substring(1);
        paramNames.push(paramName);
        if (!node.paramChild) {
          node.paramChild = this.createNode(segment);
          node.paramChild.paramName = paramName;
        } else if (node.paramChild.paramName !== paramName) {
          // 参数名冲突警告（但不影响功能）
          console.warn(
            `⚠️  路由参数名冲突: 位置 "${node.path || "/"}" 下已有参数 ":${node.paramChild.paramName}"，` +
              `新路由使用 ":${paramName}"。建议使用一致的参数名。`,
          );
        }
        if (
          node.wildcardChild?.handlers?.[method] &&
          i === segments.length - 1
        ) {
          console.warn(
            `⚠️  潜在路由冲突: ${method} ${pattern} 与 ${node.wildcardChild.handlers[method].pattern}`,
          );
        }
        node = node.paramChild;
      } else if (firstChar === "*") {
        // 通配符节点
        paramNames.push(segment.substring(1) || "*");
        if (node.paramChild?.handlers?.[method]) {
          console.warn(
            `⚠️  潜在路由冲突: ${method} ${pattern} 与 ${node.paramChild.handlers[method].pattern}`,
          );
        }
        if (!node.wildcardChild) {
          node.wildcardChild = this.createNode(segment);
          node.wildcardChild.paramName =
            segment.length > 1 ? segment.substring(1) : "*";
        }
        node = node.wildcardChild;
        break;
      } else {
        // 静态路径节点
        if (!node.children[segment]) {
          node.children[segment] = this.createNode(segment);
        }
        node = node.children[segment];
      }
    }

    const handlers: RouteHandlers = (node.handlers ??= Object.create(null));
    const previous = handlers[method];
    if (previous) {
      console.warn(
        `⚠️  路由冲突: ${method} ${pattern} 覆盖 ${previous.pattern}`,
      );
    }
    const routeHandler = { pattern, handler, middleware, paramNames };
    this.compile(routeHandler);
    handlers[method] = routeHandler;
    if (!paramNames.length) {
      this.literals.set("/" + segments.join("/"), handlers);
    } else if (
      paramNames.length === 1 &&
      segments.at(-1)?.startsWith(":") &&
      !segments.some((segment) => segment.startsWith("*"))
    ) {
      this.terminalParams.set(segments.slice(0, -1).join("/"), handlers);
    }
    return previous?.pattern;
  }

  /** 预编译所有路由（在添加全局中间件后调用） */
  precompileAll(globalMiddleware: Middleware[]): void {
    this.globalMiddleware = globalMiddleware;
    if (this.compiler) this.precompileNode(this.root);
  }

  private precompileNode(node: RadixNode): void {
    for (const method in node.handlers) {
      this.compile(node.handlers[method as Method]!);
    }

    for (const key in node.children) {
      this.precompileNode(node.children[key]);
    }

    if (node.paramChild) {
      this.precompileNode(node.paramChild);
    }

    if (node.wildcardChild) {
      this.precompileNode(node.wildcardChild);
    }
  }

  /** 匹配路由 */
  match(method: Method, path: string): MatchResult | null {
    const literal = this.literals.get(path);
    if (literal) return this.materialize(literal[method]);
    if (
      this.terminalParams.size &&
      path.startsWith("/") &&
      !path.endsWith("/") &&
      !path.includes("//")
    ) {
      const slash = path.lastIndexOf("/");
      const handlers = this.terminalParams.get(path.slice(1, slash));
      if (handlers)
        return this.materialize(handlers[method], path.slice(slash + 1));
    }
    const values: string[] = [];
    const handlers = this.matchPath(this.root, this.splitPath(path), 0, values);
    return this.materialize(handlers?.[method], values);
  }

  private materialize(
    routeHandler?: RouteHandler,
    values?: string | string[],
  ): MatchResult | null {
    if (!routeHandler) return null;
    const params: Record<string, string> = Object.create(null);
    if (typeof values === "string") params[routeHandler.paramNames[0]] = values;
    else if (values) {
      for (let i = 0; i < routeHandler.paramNames.length; i++) {
        params[routeHandler.paramNames[i]] = values[i];
      }
    }

    return {
      handler: routeHandler.handler,
      middleware: routeHandler.middleware,
      params,
      compiled: routeHandler.compiled,
    };
  }

  /**
   * 先按静态、参数、通配符的顺序确定完整路径，再由调用方选择方法。
   * 只有路径不完整才回溯，方法不匹配不能改走另一条路由。
   */
  private matchPath(
    node: RadixNode,
    segments: string[],
    index: number,
    paramValues?: string[],
  ): RouteHandlers | undefined {
    if (index === segments.length) return node.handlers;

    const segment = segments[index];

    // 1. 静态路径
    const staticChild = node.children[segment];
    if (staticChild) {
      const result = this.matchPath(
        staticChild,
        segments,
        index + 1,
        paramValues,
      );
      if (result) return result;
    }

    // 2. 动态参数
    if (node.paramChild) {
      paramValues?.push(segment);
      const result = this.matchPath(
        node.paramChild,
        segments,
        index + 1,
        paramValues,
      );
      if (result) return result;
      paramValues?.pop();
    }

    // 3. 通配符至少匹配一段，枚举允许的方法时无需拼接参数。
    const wildcard = node.wildcardChild?.handlers;
    if (wildcard) paramValues?.push(segments.slice(index).join("/"));
    return wildcard;
  }

  /** 与请求分发共用完整路径匹配，避免在监控中再次构造参数对象。 */
  getRoutePattern(path: string, method?: Method): string | undefined {
    const handlers = this.matchPath(this.root, this.splitPath(path), 0);
    if (!handlers) return;
    if (method && handlers[method]) return handlers[method].pattern;
    for (const key in handlers) return handlers[key as Method]?.pattern;
  }

  getRoutePatterns(path: string): string[] {
    const handlers = this.matchPath(this.root, this.splitPath(path), 0);
    return handlers ? [...new Set(Object.values(handlers).map(route => route.pattern))] : [];
  }

  /** 405 和自动 OPTIONS 只使用同一条完整路径上的方法。 */
  getAllowedMethods(path: string): Method[] {
    const handlers = this.matchPath(this.root, this.splitPath(path), 0);
    return handlers ? (Object.keys(handlers) as Method[]) : [];
  }

  /** 获取所有已注册的路由 */
  getRoutes(): Array<{ method: Method; path: string }> {
    const routes: Array<{ method: Method; path: string }> = [];
    this.collectRoutes(this.root, routes);
    return routes;
  }

  private collectRoutes(
    node: RadixNode,
    routes: Array<{ method: Method; path: string }>,
  ): void {
    for (const method in node.handlers) {
      const route = node.handlers[method as Method];
      if (route) routes.push({ method: method as Method, path: route.pattern });
    }

    for (const key in node.children) {
      this.collectRoutes(node.children[key], routes);
    }

    if (node.paramChild) {
      this.collectRoutes(node.paramChild, routes);
    }

    if (node.wildcardChild) {
      this.collectRoutes(node.wildcardChild, routes);
    }
  }
}
