import { smallBody } from "../utils/small-response";
/**
 * 优化的 Response 写入
 * 流式写入，避免内存拷贝
 */

import type { ServerResponse } from "node:http";

/** Write the final headers once, preserving distinct Set-Cookie fields. */
function writeHeaders(response: Response, outgoing: ServerResponse) {
  outgoing.statusCode = response.status;
  let cookies: string[] | undefined;
  response.headers.forEach((value, name) => {
    if (name === "set-cookie") (cookies ??= []).push(value);
    else outgoing.setHeader(name, value);
  });
  if (cookies) outgoing.setHeader("set-cookie", cookies);
}

/**
 * 流式写入 Response body 到 ServerResponse
 * 支持背压处理，避免内存溢出
 */
async function writeBodyStream(
  body: ReadableStream<Uint8Array>,
  outgoing: ServerResponse,
): Promise<void> {
  const reader = body.getReader();
  let resume: (() => void) | undefined;
  const onClose = () => {
    resume?.();
    void reader.cancel().catch(() => {});
  };
  outgoing.once("close", onClose);
  try {
    while (!outgoing.destroyed) {
      const { done, value } = await reader.read();
      if (done || outgoing.destroyed) break;
      if (!outgoing.write(value)) {
        // 断开连接后不再有 drain，close 也必须唤醒等待方。
        await new Promise<void>((resolve) => {
          resume = resolve;
          outgoing.once("drain", resolve);
        });
        outgoing.off("drain", resume!);
        resume = undefined;
      }
    }
  } finally {
    outgoing.off("close", onClose);
    reader.releaseLock();
  }
}

/**
 * 将 Web Response 写入 Node.js ServerResponse
 * 流式写入，零拷贝
 */
export async function writeResponse(
  response: Response,
  outgoing: ServerResponse,
): Promise<void> {
  writeHeaders(response, outgoing);
  const body = response.body;

  // 无 body 的情况
  if (!body) {
    outgoing.end();
    return;
  }

  const text = smallBody(response, body);
  if (text !== undefined) {
    // Mark the original body consumed. Don't await cancel on a cloned tee:
    // that can wait forever for the other branch to finish.
    void body.cancel().catch(() => {});
    outgoing.end(text);
    return;
  }

  // 流式写入 body
  try {
    await writeBodyStream(body, outgoing);
    if (!outgoing.destroyed) outgoing.end();
  } catch (error) {
    // 处理客户端提前断开等情况
    if (!outgoing.destroyed) {
      outgoing.destroy(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }
}

/**
 * 简化版写入（用于已知小体积响应）
 * 直接 arrayBuffer 转换，适用于确定的小响应
 */
export async function writeResponseSimple(
  response: Response,
  outgoing: ServerResponse,
): Promise<void> {
  writeHeaders(response, outgoing);
  const body = response.body;
  if (!body) {
    outgoing.end();
    return;
  }

  // 对于小响应，直接读取全部内容
  const buffer = await response.arrayBuffer();
  outgoing.end(Buffer.from(buffer));
}
