/**
 * 原生监控模块（零外部依赖）
 *
 * 特性：
 * - P50/P95/P99 百分位数统计
 * - 按路径分组统计
 * - 时间窗口统计（1分钟/5分钟/1小时）
 * - RPS 计算（每秒请求数）
 * - 状态码分布
 * - 环形缓冲区（内存友好）
 * - 采样率控制
 * - 路径排除
 * - 自定义回调
 */

import type { Server } from "../server";

// ========== 类型定义 ==========

/** 监控配置 */
export interface MonitoringConfig {
  /** 是否启用监控，默认 true */
  enabled?: boolean;
  /** 是否输出到控制台，默认 true */
  console?: boolean;
  /** 慢请求阈值（毫秒），默认 1000 */
  slowThreshold?: number;
  /** 最大记录数，默认 1000 */
  maxRecords?: number;
  /** 路径统计条目上限，默认与 maxRecords 相同，达到后淘汰最久未访问的路径 */
  maxPaths?: number;
  /** 默认按路由模板聚合，设为 false 时按实际路径聚合 */
  groupByRoute?: boolean;
  /** 采样率 0-1，默认 1（全部记录） */
  samplingRate?: number;
  /** 排除的路径（不记录） */
  excludePaths?: string[];
  /** 自定义标签 */
  tags?: Record<string, string>;
  /** 请求完成回调 */
  onRequest?: (metrics: MonitoringMetrics) => void;
  /** 慢请求回调 */
  onSlowRequest?: (metrics: MonitoringMetrics) => void;
}

/** 监控指标 */
export interface MonitoringMetrics {
  requestId: string;
  method: string;
  path: string;
  statusCode: number;
  totalTime: number;
  timestamp: number;
  memoryUsage: MemoryInfo;
}

/** 内存信息 */
export interface MemoryInfo {
  heapUsed: number;
  heapTotal: number;
}

/** 路径统计 */
export interface PathStats {
  count: number;
  totalTime: number;
  avgTime: number;
  minTime: number;
  maxTime: number;
  errorCount: number;
}

/** 时间窗口统计 */
export interface TimeWindowStats {
  /** 请求数 */
  requests: number;
  /** 成功数 */
  successful: number;
  /** 失败数 */
  failed: number;
  /** 错误率 */
  errorRate: number;
  /** 平均响应时间 */
  avgTime: number;
  /** RPS（每秒请求数） */
  rps: number;
}

/** 状态码分布 */
export interface StatusCodeDistribution {
  /** 2xx 成功 */
  "2xx": number;
  /** 3xx 重定向 */
  "3xx": number;
  /** 4xx 客户端错误 */
  "4xx": number;
  /** 5xx 服务器错误 */
  "5xx": number;
  /** 详细分布 */
  detail: Record<number, number>;
}

/** 监控状态 */
export interface MonitoringStatus {
  enabled: boolean;
  /** 服务运行时间（毫秒） */
  uptime: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  errorRate: number;
  /** 平均响应时间（毫秒） */
  avgResponseTime: number;
  /** P50 响应时间（毫秒） */
  p50: number;
  /** P95 响应时间（毫秒） */
  p95: number;
  /** P99 响应时间（毫秒） */
  p99: number;
  /** 最小响应时间 */
  minTime: number;
  /** 最大响应时间 */
  maxTime: number;
  /** 当前 RPS */
  rps: number;
  /** 状态码分布 */
  statusCodes: StatusCodeDistribution;
  /** 时间窗口统计 */
  timeWindows: {
    /** 最近 1 分钟 */
    last1min: TimeWindowStats;
    /** 最近 5 分钟 */
    last5min: TimeWindowStats;
    /** 最近 1 小时 */
    last1hour: TimeWindowStats;
  };
  /** 按路径统计 */
  byPath: Record<string, PathStats>;
  /** 内存使用 */
  memoryUsage: {
    heapUsed: string;
    heapTotal: string;
  };
  /** 最近请求 */
  recentRequests: MonitoringMetrics[];
}

/** 带监控的 Server */
export interface MonitoredServer extends Server {
  getMonitoringStatus(): MonitoringStatus;
  getMonitoringMetrics(): MonitoringMetrics[];
  getPathStats(path: string, method?: string): PathStats | undefined;
  getTimeWindowStats(windowMs: number): TimeWindowStats;
  getRPS(): number;
  getStatusCodeDistribution(): StatusCodeDistribution;
  resetMonitoring(): void;
}

// ========== 常量 ==========

const ONE_MINUTE = 60 * 1000;
const FIVE_MINUTES = 5 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

// ========== 环形缓冲区 ==========

function createRingBuffer<T>(capacity: number) {
  const buffer: T[] = [];
  let head = 0;
  let size = 0;

  return {
    push(item: T) {
      buffer[head % capacity] = item;
      head++;
      if (size < capacity) size++;
    },

    toArray(): T[] {
      if (size === 0) return [];
      if (size < capacity) {
        return buffer.slice(0, size);
      }
      const start = head % capacity;
      return [...buffer.slice(start), ...buffer.slice(0, start)];
    },

    clear() {
      buffer.length = 0;
      head = 0;
      size = 0;
    },
  };
}

// ========== 工具函数 ==========

function generateRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function getMemoryInfo(): MemoryInfo {
  if (typeof process !== "undefined" && process.memoryUsage) {
    const mem = process.memoryUsage();
    return { heapUsed: mem.heapUsed, heapTotal: mem.heapTotal };
  }
  return { heapUsed: 0, heapTotal: 0 };
}

function formatMemory(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(2) + "MB";
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, index)];
}

function shouldExclude(path: string, excludePaths: string[]): boolean {
  return excludePaths.some(
    (p) =>
      path === p ||
      path.startsWith(p + "/") ||
      (p.endsWith("*") && path.startsWith(p.slice(0, -1)))
  );
}

function getStatusCodeCategory(code: number): "2xx" | "3xx" | "4xx" | "5xx" {
  if (code >= 200 && code < 300) return "2xx";
  if (code >= 300 && code < 400) return "3xx";
  if (code >= 400 && code < 500) return "4xx";
  return "5xx";
}

// ========== 监控状态管理 ==========

function createMonitorState(config: Required<MonitoringConfig>) {
  const buffer = createRingBuffer<MonitoringMetrics>(config.maxRecords);
  type MethodStats = Omit<PathStats, "avgTime">;
  const pathStats = new Map<string, Map<string, MethodStats>>();
  const verbs = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

  function aggregate(keys: string[], method?: string): PathStats | undefined {
    const result = { count: 0, totalTime: 0, avgTime: 0, minTime: Infinity, maxTime: 0, errorCount: 0 };
    for (const key of keys) {
      const bucket = pathStats.get(key);
      if (!bucket) continue;
      for (const [verb, stats] of bucket) {
        if (method && verb !== method) continue;
        result.count += stats.count;
        result.totalTime += stats.totalTime;
        result.minTime = Math.min(result.minTime, stats.minTime);
        result.maxTime = Math.max(result.maxTime, stats.maxTime);
        result.errorCount += stats.errorCount;
      }
    }
    if (!result.count) return;
    result.avgTime = result.totalTime / result.count;
    return result;
  }
  const startTime = Date.now();

  // One slot per UTC second for one hour, independent of detail retention.
  type Bucket = { second: number; count: number; failed: number; time: number };
  const seconds: Bucket[] = [];
  const capacity = ONE_HOUR / 1000;
  const counters = () => ({
    count: 0, failed: 0, time: 0, min: Infinity, max: 0,
    codes: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0, detail: {} } as StatusCodeDistribution,
  });
  let totals = counters();

  function record(m: MonitoringMetrics) {
    const second = Math.floor(m.timestamp / 1000);
    const slot = second % capacity;
    let bucket = seconds[slot];
    if (bucket?.second !== second) {
      bucket = seconds[slot] = { second, count: 0, failed: 0, time: 0 };
    }
    bucket.count++;
    totals.count++;
    if (m.statusCode >= 400) {
      bucket.failed++;
      totals.failed++;
    }
    bucket.time += m.totalTime;
    totals.time += m.totalTime;
    totals.min = Math.min(totals.min, m.totalTime);
    totals.max = Math.max(totals.max, m.totalTime);
    const codes = totals.codes;
    codes[getStatusCodeCategory(m.statusCode)]++;
    codes.detail[m.statusCode] = (codes.detail[m.statusCode] ?? 0) + 1;
  }

  function calcTimeWindowStats(windowMs: number): TimeWindowStats {
    const now = Date.now();
    const second = Math.floor(now / 1000);
    let count = 0, failed = 0, time = 0;
    if (windowMs >= 1000 && windowMs <= ONE_HOUR && windowMs % 1000 === 0) {
      for (let i = 0; i < windowMs / 1000; i++) {
        const bucket = seconds[(second - i) % capacity];
        if (bucket?.second !== second - i) continue;
        count += bucket.count;
        failed += bucket.failed;
        time += bucket.time;
      }
    } else {
      // Retain the detail-based API for custom subsecond or longer windows.
      for (const m of buffer.toArray()) {
        if (m.timestamp < now - windowMs) continue;
        count++;
        if (m.statusCode >= 400) failed++;
        time += m.totalTime;
      }
    }
    return {
      requests: count,
      successful: count - failed,
      failed,
      errorRate: count ? Number((failed / count).toFixed(4)) : 0,
      avgTime: count ? Number((time / count).toFixed(2)) : 0,
      rps: windowMs > 0 ? Number((count * 1000 / windowMs).toFixed(2)) : 0,
    };
  }

  function calcStatusCodeDistribution(): StatusCodeDistribution {
    return { ...totals.codes, detail: { ...totals.codes.detail } };
  }

  function calcCurrentRPS(): number {
    return calcTimeWindowStats(10000).rps;
  }

  return {
    addMetrics(m: MonitoringMetrics, key: string) {
      record(m);
      buffer.push(m);

      // 更新路径统计
      const bucket = pathStats.get(key) ?? new Map<string, MethodStats>();
      // Bound arbitrary extension verbs from invalid requests as well.
      const verb = verbs.has(m.method) ? m.method : "*";
      const stats = bucket.get(verb) || {
        count: 0,
        totalTime: 0,
        minTime: Infinity,
        maxTime: 0,
        errorCount: 0,
      };

      stats.count++;
      stats.totalTime += m.totalTime;
      stats.minTime = Math.min(stats.minTime, m.totalTime);
      stats.maxTime = Math.max(stats.maxTime, m.totalTime);
      if (m.statusCode >= 400) stats.errorCount++;

      pathStats.delete(key);
      if (pathStats.size >= config.maxPaths) {
        pathStats.delete(pathStats.keys().next().value!);
      }
      bucket.set(verb, stats);
      pathStats.set(key, bucket);
    },

    getMetrics: () => buffer.toArray(),

    getPathStats: aggregate,

    getTimeWindowStats: calcTimeWindowStats,

    getRPS: calcCurrentRPS,

    getStatusCodeDistribution: calcStatusCodeDistribution,

    reset() {
      buffer.clear();
      seconds.length = 0;
      totals = counters();
      pathStats.clear();
    },

    getStatus(): MonitoringStatus {
      const metrics = buffer.toArray();
      const { count: total, failed } = totals;
      const sortedTimes = metrics.map((m) => m.totalTime).sort((a, b) => a - b);
      const avgTime = total ? totals.time / total : 0;

      const mem = getMemoryInfo();

      const byPath: Record<string, PathStats> = {};
      pathStats.forEach((_, path) => {
        byPath[path] = aggregate([path])!;
      });

      return {
        enabled: config.enabled,
        uptime: Date.now() - startTime,
        totalRequests: total,
        successfulRequests: total - failed,
        failedRequests: failed,
        errorRate: total ? Number((failed / total).toFixed(4)) : 0,
        avgResponseTime: Number(avgTime.toFixed(2)),
        p50: Number(percentile(sortedTimes, 50).toFixed(2)),
        p95: Number(percentile(sortedTimes, 95).toFixed(2)),
        p99: Number(percentile(sortedTimes, 99).toFixed(2)),
        minTime: total ? Number(totals.min.toFixed(2)) : 0,
        maxTime: Number(totals.max.toFixed(2)),
        rps: calcCurrentRPS(),
        statusCodes: calcStatusCodeDistribution(),
        timeWindows: {
          last1min: calcTimeWindowStats(ONE_MINUTE),
          last5min: calcTimeWindowStats(FIVE_MINUTES),
          last1hour: calcTimeWindowStats(ONE_HOUR),
        },
        byPath,
        memoryUsage: {
          heapUsed: formatMemory(mem.heapUsed),
          heapTotal: formatMemory(mem.heapTotal),
        },
        recentRequests: metrics.slice(-5),
      };
    },
  };
}

// ========== 日志输出 ==========

// Observers cannot replace a completed response or block another observer.
function notify(callback: (metrics: MonitoringMetrics) => unknown, metrics: MonitoringMetrics) {
  try {
    const result = callback(metrics);
    if (result) void Promise.resolve(result).catch(reportObserverError);
  } catch (error) {
    reportObserverError(error);
  }
}

function reportObserverError(error: unknown) {
  console.error("Monitoring callback failed", error);
}

function logRequest(
  metrics: MonitoringMetrics,
  slowThreshold: number,
  enabled: boolean
) {
  if (!enabled) return;

  const status = metrics.statusCode < 400 ? "✅" : "❌";
  const speed = metrics.totalTime > slowThreshold ? "🐌" : "⚡";

  console.log(
    `${status} ${metrics.method} ${metrics.path} - ${metrics.statusCode} (${speed} ${metrics.totalTime.toFixed(2)}ms)`
  );
}

// ========== 主函数 ==========

const defaultConfig: Required<MonitoringConfig> = {
  enabled: true,
  console: true,
  slowThreshold: 1000,
  maxRecords: 1000,
  maxPaths: 1000,
  groupByRoute: true,
  samplingRate: 1,
  excludePaths: [],
  tags: { framework: "vafast" },
  onRequest: () => {},
  onSlowRequest: () => {},
};

/**
 * 为 Server 添加监控能力
 *
 * @example
 * ```ts
 * const server = new Server(routes)
 * const monitored = withMonitoring(server, {
 *   slowThreshold: 500,
 *   excludePaths: ['/health'],
 *   onSlowRequest: (m) => console.warn('Slow!', m.path)
 * })
 *
 * // 获取完整状态
 * const status = monitored.getMonitoringStatus()
 * console.log(`P99: ${status.p99}ms`)
 * console.log(`RPS: ${status.rps}`)
 * console.log(`Last 1min errors: ${status.timeWindows.last1min.errorRate}`)
 *
 * // 单独获取 RPS
 * console.log(`Current RPS: ${monitored.getRPS()}`)
 *
 * // 自定义时间窗口
 * const last30sec = monitored.getTimeWindowStats(30000)
 * ```
 */
export function withMonitoring(
  server: Server,
  config: MonitoringConfig = {}
): MonitoredServer {
  const finalConfig = { ...defaultConfig, ...config };
  finalConfig.maxPaths = config.maxPaths ?? finalConfig.maxRecords;
  for (const key of ["maxRecords", "maxPaths"] as const) {
    if (!Number.isSafeInteger(finalConfig[key]) || finalConfig[key] < 1) {
      throw new RangeError(key + " must be a positive integer");
    }
  }
  const statsKey = (path: string, method?: string) =>
    finalConfig.groupByRoute ? server.getRoutePattern(path, method) ?? path : path;
  const state = createMonitorState(finalConfig);
  const originalFetch = server.fetch.bind(server);

  if (finalConfig.enabled && finalConfig.console) {
    console.log("✅ Monitoring enabled");
    console.log(`📊 Config:`, {
      slowThreshold: `${finalConfig.slowThreshold}ms`,
      maxRecords: finalConfig.maxRecords,
      samplingRate: finalConfig.samplingRate,
      excludePaths: finalConfig.excludePaths,
    });
  }

  const monitoredFetch = async (req: Request): Promise<Response> => {
    if (!finalConfig.enabled) {
      return originalFetch(req);
    }

    const { pathname } = new URL(req.url);

    if (shouldExclude(pathname, finalConfig.excludePaths)) {
      return originalFetch(req);
    }

    if (finalConfig.samplingRate <= 0 || (finalConfig.samplingRate < 1 && Math.random() >= finalConfig.samplingRate)) {
      return originalFetch(req);
    }

    const startTime = performance.now();
    const requestId = generateRequestId();
    const method = req.method;

    let statusCode = 500;
    try {
      const response = await originalFetch(req);
      statusCode = response.status;
      return response;
    } finally {
      const totalTime = performance.now() - startTime;
      const metrics: MonitoringMetrics = {
        requestId,
        method,
        path: pathname,
        statusCode,
        totalTime,
        timestamp: Date.now(),
        memoryUsage: getMemoryInfo(),
      };

      state.addMetrics(metrics, statsKey(pathname, method));
      logRequest(metrics, finalConfig.slowThreshold, finalConfig.console);

      notify(finalConfig.onRequest, metrics);
      if (totalTime > finalConfig.slowThreshold) {
        notify(finalConfig.onSlowRequest, metrics);
      }
    }
  };

  return Object.assign(Object.create(server), {
    fetch: monitoredFetch,
    use: server.use.bind(server),
    addRoute: server.addRoute.bind(server),
    addRoutes: server.addRoutes.bind(server),
    getMonitoringStatus: state.getStatus,
    getMonitoringMetrics: state.getMetrics,
    getPathStats(path: string, method?: string) {
      const exact = state.getPathStats([path], method);
      if (exact || !finalConfig.groupByRoute) return exact;
      const patterns = server.getRoutePatterns(path);
      // An explicit template must never borrow a different template's data.
      return patterns.includes(path) ? undefined : state.getPathStats(patterns, method);
    },
    getTimeWindowStats: state.getTimeWindowStats,
    getRPS: state.getRPS,
    getStatusCodeDistribution: state.getStatusCodeDistribution,
    resetMonitoring: state.reset,
  }) as MonitoredServer;
}

/**
 * 创建带监控的 Server（便捷函数）
 */
export function createMonitoredServer(
  ServerClass: typeof Server,
  routes: ConstructorParameters<typeof Server>[0],
  config?: MonitoringConfig
): MonitoredServer {
  const server = new ServerClass(routes);
  return withMonitoring(server, config);
}
