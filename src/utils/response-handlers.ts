import type { Handler } from "../types";

/** 只标记框架内部已执行 autoResponse 的包装器。用户替换 handler 后仍走通用映射。 */
export const responseHandlers = new WeakSet<Handler>();
