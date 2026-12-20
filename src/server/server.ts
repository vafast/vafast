/**
 * Vafast 核心服务器
 *
 * 基于 Radix Tree 的高性能路由匹配
 * 时间复杂度: O(k)，k 为路径段数
 */

import type { Method, Middleware } from "../types";
import type { ProcessedRoute } from "../defineRoute";
import { composeMiddleware, errorHandler } from "../middleware";
import { json } from "../utils/response";
import { BaseServer } from "./base-server";
import { RadixRouter } from "../router/radix-tree";
import { getApiSpec } from "../utils/contract";
import {
  scopeRequest,
  requestRegistry,
  RouteRegistry,
  setGlobalRegistry,
} from "../utils/route-registry";

// Keep executable routes private to the server. Public metadata queries never
// expose handlers, middleware, or a second independently maintained index.
class ServerRoutes extends RouteRegistry {
  constructor(private readonly router: RadixRouter) {
    super([]);
  }

  override resolve(method: string, path: string) {
    const exact = this.get(method, path);
    if (exact) return exact;
    const pattern = this.router.getRoutePattern(path, method as Method);
    return pattern === undefined ? undefined : this.get(method, pattern);
  }

  snapshots(): ProcessedRoute[] {
    return this.entries.map(({ route }) => ({ ...route }));
  }
}

/**
 * Vafast 服务器
 *
 * @example
 * ```typescript
 * const routes = defineRoutes([
 *   defineRoute({ method: "GET", path: "/", handler: () => "Hello" }),
 * ])
 * const server = new Server(routes)
 * export default { fetch: server.fetch }
 * ```
 */
export class Server extends BaseServer {
  private readonly router = new RadixRouter();
  private readonly registry = new ServerRoutes(this.router);
  private prefix: Middleware[] = [errorHandler];

  constructor(routes: readonly ProcessedRoute[] = []) {
    super();
    this.router.setCompiler(composeMiddleware);
    this.router.precompileAll(this.prefix);
    this.registerRoutes(routes);
    if (routes.length) setGlobalRegistry(this.registry);
  }

  override use(mw: Middleware): void {
    super.use(mw);
    // 内层将路由错误转为 Response，允许 CORS 等中间件后处理。
    // 外层捕获全局中间件本身抛出的错误。
    this.prefix = [errorHandler, ...this.globalMiddleware, errorHandler];
    this.router.precompileAll(this.prefix);
  }

  private registerRoutes(routes: readonly ProcessedRoute[]): void {
    if (!routes.length) return;

    for (const source of routes) {
      const route = {
        ...source,
        middleware: source.middleware && Object.freeze([...source.middleware]),
      };
      const previousPath = this.router.register(
        route.method as Method,
        route.path,
        route.handler,
        (route.middleware || []) as Middleware[],
      );
      this.registry.register(route, previousPath);
    }

    this.logRoutes(routes);
  }

  /** 快速提取 pathname */
  private extractPathname(url: string): string {
    let start = url.indexOf("://");
    start = start === -1 ? 0 : start + 3;

    const pathStart = url.indexOf("/", start);
    if (pathStart === -1) return "/";

    let end = url.indexOf("?", pathStart);
    if (end === -1) end = url.indexOf("#", pathStart);
    if (end === -1) end = url.length;

    return url.substring(pathStart, end) || "/";
  }

  /** 生成 404/405 响应 */
  private createErrorResponse(method: string, pathname: string): Response {
    const allowedMethods = this.router.getAllowedMethods(pathname);
    if (allowedMethods.length > 0) {
      return json(
        {
          code: 405,
          message: `Method ${method} not allowed for this endpoint`,
          allowedMethods,
        },
        405,
        { Allow: allowedMethods.join(", ") },
      );
    }
    return json({ code: 404, message: "Not Found" }, 404);
  }

  /** 处理请求 */
  fetch = (req: Request): Promise<Response> => {
    try {
      // 直接交还已编译处理链的 Promise，避免 async 额外包装。
      return requestRegistry.run(
        this.registry,
        this.dispatch,
        scopeRequest(req, this.registry),
      );
    } catch (error) {
      return Promise.reject(error);
    }
  };

  private dispatch = (req: Request): Promise<Response> => {
    const pathname = this.extractPathname(req.url);
    const method = req.method as Method;

    const match = this.router.match(method, pathname);

    if (match) {
      (req as unknown as Record<string, unknown>).params = match.params;

      return match.compiled!(req);
    }

    // OPTIONS 预检请求特殊处理：查找同路径其他方法的路由，使用其中间件
    // 这允许路由级 CORS 中间件正常工作
    if (method === "OPTIONS") {
      const allowedMethods = this.router.getAllowedMethods(pathname);
      if (allowedMethods.length > 0) {
        // Keep 0.8.5 preflights on the first registered method. A browser
        // does not send the target method's credentials during preflight.
        const route = this.router.match(allowedMethods[0], pathname)!;
        (req as unknown as Record<string, unknown>).params = route.params;
        const allMiddleware = [...this.prefix, ...route.middleware];

        // OPTIONS 请求默认返回 204（中间件如 CORS 可能会提前响应）
        const optionsHandler = () =>
          new Response(null, {
            status: 204,
            headers: { Allow: allowedMethods.join(", ") },
          });

        const handler = composeMiddleware(allMiddleware, optionsHandler);
        return handler(req);
      }
    }

    // 未匹配路由时，仍执行全局中间件（如 CORS 处理 OPTIONS 预检）
    if (this.globalMiddleware.length > 0) {
      const handler = composeMiddleware(this.prefix, () =>
        this.createErrorResponse(method, pathname),
      );
      return handler(req);
    }

    return Promise.resolve(this.createErrorResponse(method, pathname));
  };

  /** 动态添加单个路由 */
  addRoute(route: ProcessedRoute): void {
    this.registerRoutes([route]);
  }

  /** 动态添加多个路由 */
  addRoutes(routes: readonly ProcessedRoute[]): void {
    this.registerRoutes(routes);
    // 0.8.5 selects the default registry on bulk registration, not addRoute.
    if (routes.length) setGlobalRegistry(this.registry);
  }

  /** 在请求外也可以显式获取本实例的接口文档。 */
  getApiSpec = () => getApiSpec(this.registry.getAll());

  /** 按路由模板聚合监控数据，不保留具体参数值。 */
  getRoutePattern(path: string, method?: string): string | undefined {
    return this.router.getRoutePattern(path, method as Method | undefined);
  }

  getRoutePatterns(path: string): string[] {
    return this.router.getRoutePatterns(path);
  }

  /** 获取路由列表 */
  getRoutes(): Array<{ method: Method; path: string }> {
    return this.router.getRoutes();
  }

  /**
   * 获取完整的路由元信息
   *
   * 用于 API 文档生成、Webhook 事件注册、权限检查等场景
   */
  getRoutesWithMeta(): ProcessedRoute[] {
    // A caller must re-register a changed route to recompile the chain.
    return this.registry.snapshots();
  }
}
