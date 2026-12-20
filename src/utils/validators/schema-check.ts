import { TypeCompiler } from "@sinclair/typebox/compiler";
import type { TSchema } from "@sinclair/typebox";

export function createCheck(schema: TSchema) {
  return TypeCompiler.Compile(schema);
}
