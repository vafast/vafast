// src/parsers.ts
import { VafastError } from "../middleware";
import qs from "qs";
import cookie from "cookie";

// 文件信息接口
export interface FileInfo {
  name: string;
  type: string;
  size: number;
  data: ArrayBuffer;
}

// 表单数据接口
export interface FormData {
  fields: Record<string, string>;
  files: Record<string, FileInfo>;
}

/**
 * 简化的请求体解析函数
 * 优先简洁性，处理最常见的场景
 * 
 * 注意：此函数假设只用于有 body 的请求（POST/PUT/PATCH 等）
 * 对于 GET/HEAD 请求，调用方应在调用前检查请求方法
 * 参考：defineRoute.ts 中已有正确的检查逻辑
 * 
 * 如果传入 GET/HEAD 请求，会返回 null（防御性编程）
 * 这样即使调用方忘记检查，也不会导致运行时错误
 */
export async function parseBody(req: Request): Promise<unknown> {
  // 防御性检查：GET/HEAD 请求没有 body
  // HTTP 规范：GET/HEAD 请求通常不带 body，即使带了 Content-Type 也不应解析
  // 参考 Fastify: "for GET and HEAD requests, the payload is never parsed"
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD") {
    return null;
  }

  return readBody(req, req.headers.get("content-type") ?? "", false);
}

/** HTTP and SSE use the existing header snapshot and map JSON syntax errors to 400. */
export function parseRouteBody(req: Request, type = ""): Promise<unknown> {
  return readBody(req, type, true);
}

async function readBody(req: Request, type: string, route: boolean): Promise<unknown> {
  // parseBody is a public low-level helper. Preserve its original media-type
  // detection and native JSON errors for middleware calling it directly.
  const media = type.split(";", 1)[0].trim().toLowerCase();
  if (route && (media === "application/json" || media === "application/json-patch+json")) {
    const raw = await req.text();
    if (!raw.length) return undefined;
    try {
      return JSON.parse(raw);
    } catch (cause) {
      throw new VafastError("Invalid JSON body", { status: 400, expose: true, cause });
    }
  }
  if (type.includes("application/json")) return req.json();
  if (type.includes("application/x-www-form-urlencoded")) {
    const text = await req.text();
    return Object.fromEntries(new URLSearchParams(text));
  }
  if (/^multipart\/form-data(?:\s*;|$)/i.test(type)) {
    return await parseMultipartFormData(req);
  }
  return await req.text(); // fallback
}

/**
 * 解析 multipart/form-data 格式
 * 支持文件上传和普通表单字段
 */
async function parseMultipartFormData(req: Request): Promise<FormData> {
  const formData = await req.formData().catch((error: unknown) => {
    // Only classify decoder errors. Preserve cancellation, size errors and
    // failures reading already-consumed or locked streams.
    if (req.signal.aborted) throw req.signal.reason;
    if (error instanceof TypeError && /form.?data|multipart|boundary/i.test(error.message)) {
      throw new VafastError("Invalid multipart body", { status: 400, expose: true, cause: error });
    }
    throw error;
  });
  const result: FormData = {
    fields: {},
    files: {},
  };

  for (const [key, value] of formData.entries()) {
    if (
      typeof value === "object" &&
      value !== null &&
      "name" in value &&
      "type" in value &&
      "size" in value
    ) {
      // 处理文件
      const file = value as any;
      const arrayBuffer = await file.arrayBuffer();
      result.files[key] = {
        name: file.name,
        type: file.type,
        size: file.size,
        data: arrayBuffer,
      };
    } else {
      // 处理普通字段
      result.fields[key] = value as string;
    }
  }

  return result;
}

/**
 * 解析请求体为特定类型
 * 提供类型安全的解析方法
 */
export async function parseBodyAs<T>(req: Request): Promise<T> {
  const body = await parseBody(req);
  return body as T;
}

/**
 * 解析请求体为表单数据
 * 专门用于处理 multipart/form-data
 * 
 * 支持的 HTTP 方法：
 * - POST：创建新资源（最常用）
 * - PUT：替换指定资源
 * - PATCH：部分更新（较少用于文件上传）
 * 
 * 注意：GET/HEAD 请求没有 body，调用此函数会抛出错误
 */
export async function parseFormData(req: Request): Promise<FormData> {
  // 防御性检查：GET/HEAD 请求没有 body
  // HTTP 规范：GET/HEAD 请求不应有 body
  // 文件上传通常使用 POST（新建）或 PUT（替换）
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD") {
    throw new Error("GET/HEAD 请求不能包含表单数据");
  }

  const contentType = req.headers.get("content-type") || "";

  if (!contentType.includes("multipart/form-data")) {
    throw new Error("请求不是 multipart/form-data 格式");
  }

  return await parseMultipartFormData(req);
}

/**
 * 解析请求体为文件
 * 专门用于处理文件上传
 * 
 * 支持的 HTTP 方法：
 * - POST：上传新文件，服务器决定存储位置（最常用）
 * - PUT：上传到指定位置，或替换已有文件
 * 
 * 业界实践参考：
 * - AWS S3、阿里云 OSS 等主流云存储都支持 POST 和 PUT
 * - POST 用于表单上传（multipart），PUT 用于直接上传（binary）
 * 
 * 注意：GET/HEAD 请求没有 body，调用此函数会抛出错误
 */
export async function parseFile(req: Request): Promise<FileInfo> {
  // 防御性检查：GET/HEAD 请求没有 body
  // HTTP 规范：GET/HEAD 请求不应有 body
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD") {
    throw new Error("GET/HEAD 请求不能包含文件");
  }

  const contentType = req.headers.get("content-type") || "";

  if (!contentType.includes("multipart/form-data")) {
    throw new Error("请求不是 multipart/form-data 格式");
  }

  const formData = await parseMultipartFormData(req);
  const fileKeys = Object.keys(formData.files);

  if (fileKeys.length === 0) {
    throw new Error("请求中没有文件");
  }

  if (fileKeys.length > 1) {
    throw new Error("请求中包含多个文件，请使用 parseFormData");
  }

  return formData.files[fileKeys[0]];
}

/**
 * 快速提取 query string（避免创建 URL 对象）
 */
function extractQueryString(url: string): string {
  const qIndex = url.indexOf("?");
  if (qIndex === -1) return "";

  const hashIndex = url.indexOf("#", qIndex);
  return hashIndex === -1
    ? url.substring(qIndex + 1)
    : url.substring(qIndex + 1, hashIndex);
}

/** 获取查询字符串，直接返回对象 */
export function parseQuery(req: Request): Record<string, unknown> {
  const queryString = extractQueryString(req.url);
  if (!queryString) return {};
  return qs.parse(queryString);
}

/**
 * 快速解析简单查询字符串（不支持嵌套，但更快）
 * 适用于简单的 key=value&key2=value2 场景
 */
export function parseQueryFast(req: Request): Record<string, string> {
  const queryString = extractQueryString(req.url);
  if (!queryString) return {};

  const result: Record<string, string> = Object.create(null);
  const pairs = queryString.split("&");

  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex === -1) {
      result[decodeURIComponent(pair)] = "";
    } else {
      const key = decodeURIComponent(pair.substring(0, eqIndex));
      const value = decodeURIComponent(pair.substring(eqIndex + 1));
      result[key] = value;
    }
  }

  return result;
}

/** 解析请求头，返回对象 */
export function parseHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = Object.create(null);
  req.headers.forEach((value, key) => {
    headers[key] = value;
  });
  return headers;
}

/**
 * 获取单个请求头（避免解析全部）
 */
export function getHeader(req: Request, name: string): string | null {
  return req.headers.get(name);
}

/** 使用cookie库解析Cookie，保证可靠性 */
export function parseCookies(req: Request): Record<string, string> {
  return parseCookieHeader(req.headers.get("cookie"));
}

/** @internal Parse a snapshot, even if the handler changes req.headers. */
export function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) return {};

  try {
    const parsed = cookie.parse(cookieHeader);
    // 过滤掉undefined和null值
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value !== undefined && value !== null) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * 快速解析 Cookie（简化版，不使用外部库）
 * 适用于简单的 cookie 场景
 */
export function parseCookiesFast(req: Request): Record<string, string> {
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return {};

  const result: Record<string, string> = Object.create(null);
  const pairs = cookieHeader.split(";");

  for (const pair of pairs) {
    const trimmed = pair.trim();
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex > 0) {
      const key = trimmed.substring(0, eqIndex).trim();
      const value = trimmed.substring(eqIndex + 1).trim();
      // 移除引号
      result[key] =
        value.startsWith('"') && value.endsWith('"')
          ? value.slice(1, -1)
          : value;
    }
  }

  return result;
}

/**
 * 获取单个 Cookie 值（避免解析全部）
 */
export function getCookie(req: Request, name: string): string | null {
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return null;

  const prefix = `${name}=`;
  const pairs = cookieHeader.split(";");

  for (const pair of pairs) {
    const trimmed = pair.trim();
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.substring(prefix.length).trim();
      return value.startsWith('"') && value.endsWith('"')
        ? value.slice(1, -1)
        : value;
    }
  }

  return null;
}
