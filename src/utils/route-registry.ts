/**
 * 路由注册表
 *
 * 提供路由元信息的收集和查询能力
 * 可用于：API 文档生成、Webhook 事件注册、权限检查、审计日志等
 *
 * @example
 * ```typescript
 * // 创建注册表
 * const registry = createRouteRegistry(server.getRoutes())
 *
 * // 查询路由
 * const route = registry.get('POST', '/auth/signIn')
 *
 * // 筛选有 webhook 配置的路由
 * const webhookRoutes = registry.filter('webhook')
 *
 * // 按分类获取
 * const authRoutes = registry.getByCategory('auth')
 * ```
 */

import { requestRegistry, resolveRegistry } from './request-scope'

export { requestRegistry, setGlobalRegistry } from './request-scope'
import type { Method } from '../types'
import type { ProcessedRoute, RouteSchema } from '../defineRoute'

// Authentication and permission middleware share req.__locals. Only a
// redispatch needs a separate Request, including when both calls overlap.
const owner = Symbol("vafast.requestOwner")
type ScopedRequest = Request & { [owner]?: RouteRegistry | null }
export function scopeRequest(req: ScopedRequest, app: RouteRegistry): Request {
  const previous = req[owner]
  if (previous === undefined) {
    req[owner] = app
    return req
  }
  const copy: ScopedRequest = req.clone()
  if (previous !== app) req[owner] = null
  copy[owner] = req[owner]
  // Preserve transport metadata without copying authentication or route state.
  if ('ip' in req) Reflect.set(copy, 'ip', req.ip)
  if ('ips' in req && Array.isArray(req.ips)) Reflect.set(copy, 'ips', req.ips.slice())
  return copy
}

/**
 * 路由元信息（不含 handler 和 middleware）
 */
export interface RouteMeta {
  method: Method
  path: string
  name?: string
  description?: string
  /** Schema 定义（用于契约生成） */
  schema?: RouteSchema
  /** 扩展字段 */
  [key: string]: unknown
}

/**
 * 路由注册表
 *
 * 泛型 T 用于定义扩展字段的类型
 */
export class RouteRegistry<T extends Record<string, unknown> = Record<string, unknown>> {
  /** 所有路由元信息 */
  protected entries: { route: ProcessedRoute; meta: RouteMeta }[] = []

  /** 路由映射表：METHOD:path -> 路由位置 */
  private routeMap = new Map<string, number>()

  /** 分类映射表：category -> 路由位置 */
  private categoryMap = new Map<string, Set<number>>()

  constructor(routes: ProcessedRoute[]) {
    for (const route of routes) this.register(route)
  }

  /**
   * 增量更新注册表，已持有实例的调用方也能看到新增路由。
   * @internal
   */
  register(route: ProcessedRoute, previousPath = route.path): number {
    // 提取元信息（排除 handler 和 middleware）
    const meta: RouteMeta = {
      method: route.method as Method,
      path: route.path,
      name: route.name,
      description: route.description,
      schema: route.schema,  // 保留 schema 用于契约生成
    }

    // 检测 SSE handler 并添加标记
    const handler = route.handler as unknown as { __sse?: { readonly __brand: 'SSE' } }
    if (handler?.__sse?.__brand === 'SSE') {
      meta.sse = true
    }

    // 复制扩展字段
    for (const key of Object.keys(route)) {
      if (!['method', 'path', 'name', 'description', 'handler', 'middleware', 'schema', 'docs'].includes(key)) {
        meta[key] = route[key]
      }
    }

    // 以注册位置关联元信息和分类，覆盖路由时替换旧索引。
    const previousKey = `${route.method}:${previousPath}`
    const index = this.routeMap.get(previousKey) ?? this.entries.length
    if (previousPath !== route.path) {
      this.routeMap.delete(previousKey)
      const oldCategory = this.extractCategory(previousPath)
      const bucket = this.categoryMap.get(oldCategory)
      bucket?.delete(index)
      if (bucket?.size === 0) this.categoryMap.delete(oldCategory)
    }
    this.entries[index] = { route, meta }
    this.routeMap.set(`${route.method}:${route.path}`, index)
    const category = this.extractCategory(route.path)
    if (!this.categoryMap.has(category)) this.categoryMap.set(category, new Set())
    this.categoryMap.get(category)!.add(index)
    return index
  }

  /**
   * 提取分类（第一段路径）
   */
  private extractCategory(path: string): string {
    const segments = path.split('/').filter(Boolean)
    return segments[0] || 'root'
  }

  // ============================================
  // 查询接口
  // ============================================

  /**
   * 获取所有路由元信息
   */
  getAll(): RouteMeta[] {
    return this.entries.map(entry => entry.meta)
  }

  /**
   * 按 method + path 查询路由
   */
  get(method: string, path: string): (RouteMeta & T) | undefined {
    const index = this.routeMap.get(`${method}:${path}`)
    return index === undefined ? undefined : this.entries[index].meta as RouteMeta & T
  }

  /** Resolve a concrete URL. Standalone metadata lists have no router. */
  resolve(method: string, path: string): (RouteMeta & T) | undefined {
    return this.get(method, path)
  }

  /**
   * 检查路由是否存在
   */
  has(method: string, path: string): boolean {
    return this.routeMap.has(`${method}:${path}`)
  }

  /**
   * 按分类获取路由
   */
  getByCategory(category: string): RouteMeta[] {
    return Array.from(this.categoryMap.get(category) ?? [], index => this.entries[index].meta)
  }

  /**
   * 获取所有分类
   */
  getCategories(): string[] {
    return Array.from(this.categoryMap.keys()).sort()
  }

  /**
   * 筛选有特定字段的路由
   *
   * @example
   * ```typescript
   * // 获取所有配置了 webhook 的路由
   * const webhookRoutes = registry.filter('webhook')
   * ```
   */
  filter<K extends string>(field: K): (RouteMeta & Record<K, unknown>)[] {
    return this.getAll().filter((r) => field in r && r[field] !== undefined) as (RouteMeta & Record<K, unknown>)[]
  }

  /**
   * 按条件筛选路由
   *
   * @example
   * ```typescript
   * // 获取所有 POST 请求
   * const postRoutes = registry.filterBy(r => r.method === 'POST')
   * ```
   */
  filterBy(predicate: (route: RouteMeta) => boolean): RouteMeta[] {
    return this.getAll().filter(predicate)
  }

  /**
   * 获取路由数量
   */
  get size(): number {
    return this.entries.length
  }

  /**
   * 遍历所有路由
   */
  forEach(callback: (route: RouteMeta, index: number) => void): void {
    this.entries.forEach(({ meta }, index) => callback(meta, index))
  }

  /**
   * 映射所有路由
   */
  map<R>(callback: (route: RouteMeta, index: number) => R): R[] {
    return this.entries.map(({ meta }, index) => callback(meta, index))
  }
}

/**
 * 创建路由注册表
 *
 * @example
 * ```typescript
 * // 定义扩展字段类型
 * interface MyRouteMeta {
 *   webhook?: { eventKey: string }
 *   permission?: string
 * }
 *
 * // 创建带类型的注册表
 * const registry = createRouteRegistry<MyRouteMeta>(server.getRoutes())
 *
 * // 类型安全的查询
 * const route = registry.get('POST', '/auth/signIn')
 * if (route?.webhook) {
 *   console.log(route.webhook.eventKey)
 * }
 * ```
 */
export function createRouteRegistry<T extends Record<string, unknown> = Record<string, unknown>>(
  routes: ProcessedRoute[]
): RouteRegistry<T> {
  return new RouteRegistry<T>(routes)
}

// ============================================
// 请求内按 Server 隔离，非请求代码保留全局默认值
// ============================================

/**
 * 获取全局路由注册表
 *
 * @example
 * ```typescript
 * // 在任意文件中
 * import { getRouteRegistry } from 'vafast'
 *
 * const registry = getRouteRegistry()
 * const webhookRoutes = registry.filter('webhook')
 * ```
 *
 * @throws 如果 Server 尚未创建
 */
export function getRouteRegistry<T extends Record<string, unknown> = Record<string, unknown>>(request?: Request): RouteRegistry<T> {
  const registry = request ? (request as ScopedRequest)[owner] : resolveRegistry()
  if (request && !registry) throw new Error('Request has no unique Vafast application')
  if (!registry) {
    throw new Error('RouteRegistry not initialized. Make sure Server is created first.')
  }
  return registry as RouteRegistry<T>
}

/**
 * 按 method + path 获取单个路由
 *
 * 便捷函数，无需先获取 registry
 *
 * @example
 * ```typescript
 * // 在中间件或接口中
 * import { getRoute } from 'vafast'
 *
 * const route = getRoute('POST', '/auth/signIn')
 * if (route?.webhook) {
 *   console.log('This route has webhook:', route.webhook)
 * }
 * ```
 */
export function getRoute<T extends Record<string, unknown> = Record<string, unknown>>(
  method: string,
  path: string
): (RouteMeta & T) | undefined {
  // Middleware supplies concrete URLs. Outside dispatch retain exact lookups
  // so tools can test whether a specific template is registered.
  const active = requestRegistry.getStore() as RouteRegistry<T> | undefined
  return active ? active.resolve(method, path) : getRouteRegistry<T>().get(method, path)
}

/**
 * 获取所有路由
 *
 * @example
 * ```typescript
 * import { getAllRoutes } from 'vafast'
 *
 * const routes = getAllRoutes()
 * console.log(`Total ${routes.length} routes`)
 * ```
 */
export function getAllRoutes(): RouteMeta[] {
  return getRouteRegistry().getAll()
}

/**
 * 筛选有特定字段的路由
 *
 * @example
 * ```typescript
 * import { filterRoutes } from 'vafast'
 *
 * // 获取所有配置了 webhook 的路由
 * const webhookRoutes = filterRoutes('webhook')
 * ```
 */
export function filterRoutes<K extends string>(field: K): (RouteMeta & Record<K, unknown>)[] {
  return getRouteRegistry().filter(field)
}

/**
 * 按 HTTP 方法获取路由
 *
 * @example
 * ```typescript
 * import { getRoutesByMethod } from 'vafast'
 *
 * const getRoutes = getRoutesByMethod('GET')
 * const postRoutes = getRoutesByMethod('POST')
 * ```
 */
export function getRoutesByMethod(method: string): RouteMeta[] {
  return getRouteRegistry().filterBy(r => r.method === method)
}

