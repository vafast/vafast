import { parseClientIp, type TrustProxyOption } from "../utils/client-ip";
export { parseClientIp, type TrustProxyOption } from "../utils/client-ip";
/**
 * 优化的 Request 代理
 * 延迟创建真实 Request，减少不必要的对象分配
 */

import { Readable, Transform } from "node:stream";
import { VafastError } from "../middleware";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import type { IncomingMessage, ServerResponse } from "node:http";

// 内部 Symbol
const requestCache = Symbol("requestCache");
const incomingKey = Symbol("incoming");
const optionsKey = Symbol("options");
const controllerKey = Symbol("controller");
const urlKey = Symbol("url");
const headersKey = Symbol("headers");
const clientKey = Symbol("client");

/**
 * 从 rawHeaders 高效解析 Headers
 */
function parseHeaders(rawHeaders: string[]): Headers {
  const headers = new Headers();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const key = rawHeaders[i];
    const value = rawHeaders[i + 1];
    // 跳过 HTTP/2 伪头 (以 : 开头)
    if (key.charCodeAt(0) !== 58) {
      headers.append(key, value);
    }
  }
  return headers;
}

/**
 * 将 Node.js ReadableStream 转换为 Web 标准 ReadableStream
 * Node.js 和 Web 标准的 ReadableStream 在运行时兼容，但 TypeScript 类型不同
 */
function toWebStream(
  nodeStream: NodeReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
  // Node.js ReadableStream 和 Web ReadableStream 在运行时是兼容的
  // 这里使用类型断言是安全的，因为 Node.js >= 18 的 stream/web 完全实现了 WHATWG Streams 标准
  return nodeStream as unknown as ReadableStream<Uint8Array>;
}

/** 代理 Request 内部接口 */
interface ProxyRequestInternal {
  [requestCache]?: Request;
  [incomingKey]: IncomingMessage;
  [urlKey]: string;
  [optionsKey]?: CreateProxyRequestOptions;
  [controllerKey]?: AbortController;
  [headersKey]?: Headers;
  [clientKey]: { ip: string; ips?: string[] };
  _getRequest(): Request;
}

/** 按原始字节计数，保留流式读取和背压。超限时只终止转换流，让 HTTP 层发完 413。 */
function requestBody(proxy: ProxyRequestInternal) {
  const incoming = proxy[incomingKey];
  const options = proxy[optionsKey];
  const limit = options?.bodyLimit ?? 0;
  if (limit <= 0) return incoming;
  let received = 0;
  const limited = new Transform({
    transform(chunk, _encoding, done) {
      received += chunk.byteLength;
      if (received <= limit) return done(null, chunk);
      const error = new VafastError("Payload Too Large", { status: 413, expose: true });
      options?.onBodyLimit?.(error);
      proxy[controllerKey]?.abort(error);
      done(error);
    },
  });
  const onError = (error: Error) => limited.destroy(error);
  const onClose = () => {
    if (!incoming.complete) limited.destroy(new Error("Request interrupted"));
  };
  incoming.once("error", onError);
  incoming.once("close", onClose);
  limited.once("close", () => {
    incoming.off("error", onError);
    incoming.off("close", onClose);
    if (!incoming.complete && !incoming.destroyed) incoming.resume();
  });
  return incoming.pipe(limited);
}

// 直接传递由 HTTP 生命周期持有的信号。Node 22/24 可能回收临时 Request
// 和它派生的 signal，使仅持有下游 fetch 的请求收不到后续取消事件。
function requestSignal(proxy: ProxyRequestInternal): AbortSignal {
  if (proxy[controllerKey]) return proxy[controllerKey].signal;
  const options = proxy[optionsKey];
  const controller = options?.controller ?? new AbortController();
  proxy[controllerKey] = controller;
  const outgoing = options?.outgoing;
  if (outgoing?.destroyed) controller.abort();
  else outgoing?.once("close", () => {
    if (!outgoing.writableFinished) controller.abort();
  });
  return controller.signal;
}

/**
 * 创建真实的 Request 对象
 */
function createRealRequest(proxy: ProxyRequestInternal): Request {
  const incoming = proxy[incomingKey];
  const method = incoming.method || "GET";
  const init: RequestInit & { duplex?: string } = {
    method,
    headers: proxy[headersKey] || parseHeaders(incoming.rawHeaders),
    signal: requestSignal(proxy),
  };

  // 只有非 GET/HEAD 请求才有 body
  if (method !== "GET" && method !== "HEAD") {
    // 使用 Node.js 原生流转换，避免收集 chunks
    const nodeWebStream = Readable.toWeb(
      requestBody(proxy),
      { strategy: { highWaterMark: 1 } },
    ) as NodeReadableStream<Uint8Array>;
    init.body = toWebStream(nodeWebStream);
    init.duplex = "half";
  }

  return new Request(proxy[urlKey], init);
}

/**
 * Request 代理原型
 * 使用 Object.defineProperty 定义属性以支持 this 绑定
 */
const requestPrototype: object = {};

// 定义 method 属性
Object.defineProperty(requestPrototype, "method", {
  get() {
    const self = this as ProxyRequestInternal;
    return self[incomingKey].method || "GET";
  },
  enumerable: true,
});

// 定义 url 属性
Object.defineProperty(requestPrototype, "url", {
  get() {
    const self = this as ProxyRequestInternal;
    return self[urlKey];
  },
  enumerable: true,
});

// 定义 headers 属性（延迟解析）
Object.defineProperty(requestPrototype, "headers", {
  get() {
    const self = this as ProxyRequestInternal;
    if (!self[headersKey]) {
      self[headersKey] = parseHeaders(self[incomingKey].rawHeaders);
    }
    return self[headersKey];
  },
  enumerable: true,
});

// 定义 _getRequest 方法（获取或创建真实 Request）
Object.defineProperty(requestPrototype, "_getRequest", {
  value: function () {
    const self = this as ProxyRequestInternal;
    if (!self[requestCache]) {
      self[requestCache] = createRealRequest(self);
    }
    return self[requestCache]!;
  },
  enumerable: false,
});

Object.defineProperty(requestPrototype, "signal", {
  get() {
    return requestSignal(this as ProxyRequestInternal);
  },
  enumerable: true,
});

// 代理需要访问真实 Request 的属性
const proxyGetters = [
  "body",
  "bodyUsed",
  "cache",
  "credentials",
  "destination",
  "integrity",
  "mode",
  "redirect",
  "referrer",
  "referrerPolicy",
  "keepalive",
];

proxyGetters.forEach((key) => {
  Object.defineProperty(requestPrototype, key, {
    get() {
      const self = this as ProxyRequestInternal;
      return self._getRequest()[key as keyof Request];
    },
    enumerable: true,
  });
});

// 代理需要调用真实 Request 的方法
// 注意：对于 body 相关方法（json/text/arrayBuffer/blob/formData），GET/HEAD 请求没有 body
// 直接返回空值，避免用户误调用导致流读取异常
// 这是框架级防御，参考业界标准：Fastify "for GET and HEAD requests, the payload is never parsed"

// 定义 clone 方法（所有请求都可以克隆）
Object.defineProperty(requestPrototype, "clone", {
  value: function () {
    const self = this as ProxyRequestInternal;
    const req = self._getRequest();
    return req.clone();
  },
  enumerable: true,
});

// 定义 body 相关方法（GET/HEAD 返回空值）
const bodyMethods = ["arrayBuffer", "blob", "formData", "json", "text"] as const;

bodyMethods.forEach((key) => {
  Object.defineProperty(requestPrototype, key, {
    value: function () {
      const self = this as ProxyRequestInternal;
      const method = self[incomingKey].method || "GET";
      
      // GET/HEAD 请求没有 body，直接返回空值
      // 这样即使用户误调用 req.json() 也不会出错
      if (method === "GET" || method === "HEAD") {
        // json() 返回 null，text() 返回空字符串，其他返回对应的空值
        if (key === "json") return Promise.resolve(null);
        if (key === "text") return Promise.resolve("");
        if (key === "arrayBuffer") return Promise.resolve(new ArrayBuffer(0));
        if (key === "blob") return Promise.resolve(new Blob([]));
        if (key === "formData") return Promise.resolve(new FormData());
      }
      
      // 其他请求正常处理
      const req = self._getRequest();
      return (req[key as keyof Request] as () => Promise<unknown>).call(req);
    },
    enumerable: true,
  });
});

// 定义 ip 属性（客户端真实 IP）
Object.defineProperty(requestPrototype, "ip", {
  get() {
    const self = this as ProxyRequestInternal;
    return self[clientKey].ip;
  },
  enumerable: true,
});

// 定义 ips 属性（代理链中的所有 IP）
Object.defineProperty(requestPrototype, "ips", {
  get() {
    const self = this as ProxyRequestInternal;
    const client = self[clientKey];
    return client.ips ??= [client.ip];
  },
  enumerable: true,
});

// 设置原型链
Object.setPrototypeOf(requestPrototype, Request.prototype);

/** 创建代理 Request 的选项 */
export interface CreateProxyRequestOptions {
  /** @internal */
  controller?: AbortController;
  /** 请求体字节上限，0 表示不限制 */
  bodyLimit?: number;
  /** @internal */
  onBodyLimit?: (error: Error) => void;
  /** 将客户端断开事件传递给 Request.signal */
  outgoing?: ServerResponse;
  /** 信任代理配置 */
  trustProxy?: TrustProxyOption;
}

/**
 * 创建代理 Request
 * @param incoming Node.js IncomingMessage
 * @param defaultHost 默认主机名
 * @param options 可选配置
 */
export function createProxyRequest(
  incoming: IncomingMessage,
  defaultHost: string,
  options?: CreateProxyRequestOptions,
): Request {
  const req = Object.create(requestPrototype) as ProxyRequestInternal;
  req[incomingKey] = incoming;
  req[optionsKey] = options;

  // 构建 URL
  const host = incoming.headers.host || defaultHost;
  const protocol = (incoming.socket as { encrypted?: boolean }).encrypted
    ? "https"
    : "http";
  req[urlKey] = `${protocol}://${host}${incoming.url || "/"}`;

  // 在连接关闭前记录地址。未启用代理时，等中间件首次读取 ips 再创建数组。
  const ip = incoming.socket.remoteAddress || "";
  req[clientKey] = options?.trustProxy
    ? parseClientIp(ip, incoming.headers, options.trustProxy)
    : { ip };

  return req as unknown as Request;
}
