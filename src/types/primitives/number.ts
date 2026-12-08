import type { Brand } from "./brand.ts";

/** Deliberate "any number" marker (chain base / boundary input). */
export type PlainNumber = number;

/** Visible state: finite IEEE-754 number (excludes `NaN`, `+Infinity`, `-Infinity`). */
export type FiniteNumber = PlainNumber & Brand<"FiniteNumber">;

/** Visible state: finite safe integer. */
export type IntNumber = FiniteNumber & Brand<"IntNumber">;

/** Visible state: integer >= 0. */
export type NonNegativeIntNumber = IntNumber & Brand<"NonNegative">;

/** Visible state: integer >= 1. */
export type PositiveIntNumber = NonNegativeIntNumber & Brand<"Positive">;

/** Creation point (policy: reject). */
export function isFiniteNumber(value: unknown): value is FiniteNumber {
  return typeof value === "number" && Number.isFinite(value);
}

/** Creation point (policy: reject). */
export function toFiniteNumber(value: unknown, label = "value"): FiniteNumber {
  if (!isFiniteNumber(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  return value;
}

/** Creation point (policy: reject). */
export function isIntNumber(value: unknown): value is IntNumber {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/** Creation point (policy: reject). */
export function toIntNumber(value: unknown, label = "value"): IntNumber {
  if (!isIntNumber(value)) {
    throw new TypeError(`${label} must be a safe integer`);
  }
  return value;
}

/** Creation point (policy: reject). */
export function isNonNegativeIntNumber(value: unknown): value is NonNegativeIntNumber {
  return isIntNumber(value) && value >= 0;
}

/** Creation point (policy: reject). */
export function toNonNegativeIntNumber(value: unknown, label = "value"): NonNegativeIntNumber {
  if (!isNonNegativeIntNumber(value)) {
    throw new TypeError(`${label} must be a non-negative safe integer`);
  }
  return value;
}

/** Creation point (policy: reject). */
export function isPositiveIntNumber(value: unknown): value is PositiveIntNumber {
  return isIntNumber(value) && value > 0;
}

/** Creation point (policy: reject). */
export function toPositiveIntNumber(value: unknown, label = "value"): PositiveIntNumber {
  if (!isPositiveIntNumber(value)) {
    throw new TypeError(`${label} must be a positive safe integer`);
  }
  return value;
}
