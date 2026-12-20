export * from "./server";
export * from "./middleware";
export * from "./utils";
export * from "./router";
export * from "./defineRoute";
export * from "./types";

export type {
  ServeOptions,
  ServeResult,
  FetchHandler,
  GracefulShutdownOptions,
  RequestTimeoutOptions,
  TrustProxyOption,
} from "./node-server/serve";

// 重新导出 TypeBox，便于 `import { Type } from 'vafast'`
export {
  Type,
  FormatRegistry,
  Kind,
  type Static,
  type TSchema,
} from "@sinclair/typebox";
export { Value } from "@sinclair/typebox/value";

// 自动注册内置 format 验证器
import { registerFormats } from "./utils/formats";
registerFormats();
