import type { Brand } from "./brand.ts";

/** Deliberate "any string value is acceptable" marker (chain base / boundary input). */
export type PlainString = string;

/** Built-in Rung 1 visible state: lowercase string verified by the compiler. */
export type LowercaseString = Lowercase<string>;

/** Built-in Rung 1 visible state: uppercase string verified by the compiler. */
export type UppercaseString = Uppercase<string>;

/** Visible state: string containing at least one non-whitespace character. */
export type NonEmptyString = PlainString & Brand<"NonEmptyString">;

/**
 * Creation point (policy: reject).
 * Rejects empty or whitespace-only strings.
 */
export function isNonEmptyString(value: unknown): value is NonEmptyString {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Creation point (policy: reject).
 * Returns a `NonEmptyString` or throws `TypeError`.
 */
export function toNonEmptyString(value: unknown, label = "value"): NonEmptyString {
  if (!isNonEmptyString(value)) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value;
}

/**
 * Creation point (policy: normalize).
 * Converts a `PlainString` to `LowercaseString`.
 */
export function toLowercaseString(value: PlainString): LowercaseString {
  return value.toLowerCase() as LowercaseString;
}

/**
 * Creation point (policy: normalize).
 * Converts a `PlainString` to `UppercaseString`.
 */
export function toUppercaseString(value: PlainString): UppercaseString {
  return value.toUpperCase() as UppercaseString;
}

/** Built-in runtime guard for `PlainString`. */
export function isPlainString(value: unknown): value is PlainString {
  return typeof value === "string";
}
