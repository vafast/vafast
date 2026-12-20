// src/middleware.ts

import { responseHandlers } from "./utils/response-handlers";
import { json, mapResponse } from "./utils/response";

import type { Handler, Middleware } from "./types";
import { isValidationFailedError } from "./utils/validators/validation-errors";

/**
 * 全局 Symbol 标识 VafastError
 *
 * 使用 Symbol.for() 确保跨包共享同一个 Symbol 引用，
 * 彻底解决多包实例 instanceof 失效的问题。
 */
export const VAFAST_ERROR_SYMBOL = Symbol.for("vafast.error");

/** Vafast 自定义错误类型 */
export class VafastError extends Error {
  /** 全局标识，用于跨包识别 */
  readonly [VAFAST_ERROR_SYMBOL] = true;

  status: number;
  code: number;
  expose: boolean;

  constructor(
    message: string,
    options: {
      status?: number;
      code?: number;
      expose?: boolean;
      cause?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "VafastError";
    this.status = options.status ?? 500;
    this.code = options.code ?? options.status ?? 500;
    this.expose = options.expose ?? false;
    if (options.cause) (this as any).cause = options.cause;
  }
}

/** 检查是否是 VafastError（跨包安全） */
export function isVafastError(err: unknown): err is VafastError {
  return (
    err instanceof VafastError ||
    (typeof err === "object" &&
      err !== null &&
      (err as any)[VAFAST_ERROR_SYMBOL] === true)
  );
}

/**
 * 组合中间件链
 *
 * 纯粹的中间件组合，不自动注入任何中间件。
 * 错误处理器由 Server 在适当位置注入，确保洋葱模型正确：
 *
 * ```
 * CORS.before → errorHandler.try → auth → handler
 *                                    ↓ (error)
 *                errorHandler.catch → return errorResponse
 * CORS.after (添加 CORS 头) ← errorResponse
 * ```
 */
export function composeMiddleware(
  middleware: Middleware[],
  finalHandler: Handler,
): (req: Request) => Promise<Response> {
  // 编译时决定是否需要通用映射，避免为已标准化的响应多创建一个 Promise。
  type Step = (req: Request) => Promise<Response>;
  let chain: Step = responseHandlers.has(finalHandler)
    ? (req) => Promise.resolve(finalHandler(req))
    : (req) => Promise.resolve(finalHandler(req)).then(mapResponse);

  // 从内向外构建，next 只能在当前请求、当前层调用一次。
  for (let i = middleware.length - 1; i >= 0; i--) {
    const mw = middleware[i];
    const downstream = chain;
    if (mw === errorHandler) {
      chain = (req) => {
        try {
          return downstream(req).catch(errorResponse);
        } catch (error) {
          return Promise.resolve(errorResponse(error));
        }
      };
    } else {
      chain = (req) => {
        let called = false;
        return Promise.resolve(
          mw(req, () => {
            if (called)
              return Promise.reject(new Error("next() called multiple times"));
            called = true;
            return downstream(req);
          }),
        );
      };
    }
  }
  return chain;
}

/**
 * 全局错误处理中间件
 *
 * 捕获后续中间件和 handler 抛出的所有错误，转换为标准 JSON 响应。
 * 由 Server 自动注入到全局中间件之后、路由中间件之前。
 */
export const errorHandler: Middleware = async (_req, next) => {
  try {
    return await next();
  } catch (err) {
    return errorResponse(err);
  }
};

function errorResponse(err: unknown): Response {
  if (isValidationFailedError(err)) {
    return json(
      {
        code: err.code,
        message: err.message,
        details: err.details,
      },
      err.status,
    );
  }

  // 使用 Symbol.for() 跨包安全识别 VafastError
  if (isVafastError(err)) {
    if (err.status >= 500) console.error("服务器错误:", err);
    return json(
      {
        code: err.code,
        message: err.expose ? err.message : "发生了一个错误",
      },
      err.status,
    );
  }

  console.error("未处理的错误:", err);
  return json({ code: 500, message: "出现了一些问题" }, 500);
}
