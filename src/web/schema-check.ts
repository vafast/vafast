import type { TSchema } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

// No runtime code generation in isolates. Use the same TypeBox errors.
export function createCheck(schema: TSchema) {
  return {
    Check: (data: unknown) => Value.Check(schema, data),
    Errors: (data: unknown) => Value.Errors(schema, data),
  };
}
