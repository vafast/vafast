import type { TSchema } from "@sinclair/typebox";

const decimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** 仅转换 schema 明确声明的字段，不合法或有歧义的输入留给校验器。 */
export function coerceQueryValue(schema: TSchema, value: unknown): unknown {
  if (typeof value === "string") {
    if (schema.type === "boolean") {
      if (value === "true") return true;
      if (value === "false") return false;
    }
    if (
      (schema.type === "number" || schema.type === "integer") &&
      decimal.test(value)
    ) {
      if (schema.type === "integer" && /[.eE]/.test(value)) return value;
      const n = Number(value);
      if (
        !Number.isFinite(n) ||
        (Number.isInteger(n) && !Number.isSafeInteger(n))
      )
        return value;
      if (n === 0 && /[1-9]/.test(value.split(/[eE]/, 1)[0])) return value;
      return n;
    }
  }
  if (schema.type === "array" && schema.items && !Array.isArray(schema.items)) {
    const items = Array.isArray(value) ? value : [value];
    return items.map((item) => coerceQueryValue(schema.items, item));
  }
  if (
    schema.type === "object" &&
    schema.properties &&
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  ) {
    // parseQuery 返回本次请求独有的对象。
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (Object.hasOwn(schema.properties, key)) {
        record[key] = coerceQueryValue(schema.properties[key], record[key]);
      }
    }
  }
  return value;
}
