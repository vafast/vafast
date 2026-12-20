import { PathMatcher } from "../utils/path-matcher";
import type { Middleware } from "../types";

/**
 * 服务器基类
 * 包含所有服务器类型的公共逻辑
 */
export abstract class BaseServer {
  protected globalMiddleware: Middleware[] = [];

  use(mw: Middleware) {
    this.globalMiddleware.push(mw);
  }

  /**
   * 打印路由信息，用于调试
   */
  protected logRoutes(routes: readonly any[], type: string = "路由"): void {
    console.log(`🚀 注册${type}:`);
    for (const route of routes) {
      const method = route.method || "GET";
      const path = route.path;
      console.log(`  ${method} ${path}`);
      if (route.middleware && route.middleware.length > 0) {
        console.log(`    中间件: ${route.middleware.length} 个`);
      }
    }
    console.log("");
  }

  /**
   * 检测路由冲突
   */
  protected detectRouteConflicts(routes: any[]): void {
    // 组件路由没有 Radix Tree，按参数形状检查重复定义。
    const seen = new Map<string, string>();
    for (const route of routes) {
      const path = route.fullPath ?? route.path;
      const method = route.method ?? "GET";
      const shape = path
        .split("/")
        .filter(Boolean)
        .map((part: string) =>
          part.startsWith(":") ? ":" : part.startsWith("*") ? "*" : part,
        )
        .join("/");
      const key = `${method} ${shape}`;
      if (seen.has(key)) {
        console.warn(`⚠️  路由冲突: ${method} ${path} 与 ${seen.get(key)}`);
      }
      seen.set(key, path);
    }
  }

  /**
   * 路径匹配
   */
  protected matchPath(pattern: string, path: string): boolean {
    return PathMatcher.matchPath(pattern, path);
  }

  protected extractParams(pattern: string, path: string): Record<string, string> {
    return PathMatcher.extractParams(pattern, path);
  }
}
