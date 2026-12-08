import type { PlainBoolean } from "./boolean.ts";
import type { FiniteNumber } from "./number.ts";
import type { PlainString } from "./string.ts";

/** Opaque untrusted boundary input (replaces raw `unknown` in higher tiers). */
export type UnknownInput = unknown;

/** Named opaque record replacing anonymous `Record<string, unknown>`. */
export type OpaqueRecord = Record<PlainString, UnknownInput>;

/** Readonly opaque record for immutable boundary inputs. */
export type ReadonlyOpaqueRecord = Readonly<Record<PlainString, UnknownInput>>;

/** Strict JSON primitive union (finite numbers only). */
export type JsonPrimitive = PlainString | FiniteNumber | PlainBoolean | null;

/** Strict acyclic JSON array. */
export type JsonArray = readonly JsonValue[];

/** Strict acyclic JSON object. */
export type JsonObject = { readonly [key: PlainString]: JsonValue };

/** Any JSON-serializable acyclic value. */
export type JsonValue = JsonPrimitive | JsonArray | JsonObject;

/** Guard checking for a plain object (`Object.prototype` or `null` prototype). */
export function isPlainObject(value: UnknownInput): value is OpaqueRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Creation point guard verifying an acyclic finite JSON value. */
export function isJsonValue(
  value: UnknownInput,
  ancestors: Set<object> = new Set(),
): value is JsonValue {
  if (value === null) return true;
  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (ancestors.has(value)) return false;

  ancestors.add(value);
  let valid: boolean;
  if (Array.isArray(value)) {
    valid = true;
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.hasOwn(value, index) || !isJsonValue(value[index], ancestors)) {
        valid = false;
        break;
      }
    }
  } else if (isPlainObject(value)) {
    valid = Object.keys(value).every((key) => isJsonValue(value[key], ancestors));
  } else {
    valid = false;
  }
  ancestors.delete(value);
  return valid;
}

/** Deep-clones a validated JSON value with deterministically sorted object keys. */
export function cloneJsonValue(
  value: UnknownInput,
  label = "value",
  ancestors: Set<object> = new Set(),
): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${label} must contain only finite numbers.`);
    }
    return value as FiniteNumber;
  }
  if (typeof value !== "object") {
    throw new TypeError(`${label} must contain only JSON-compatible values.`);
  }
  if (ancestors.has(value)) {
    throw new TypeError(`${label} must not contain circular references.`);
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry, index) => cloneJsonValue(entry, `${label}[${index}]`, ancestors));
    }
    if (!isPlainObject(value)) {
      throw new TypeError(`${label} must be a plain object.`);
    }
    const clone: Record<string, JsonValue> = {};
    const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const key of keys) {
      Object.defineProperty(clone, key, {
        value: cloneJsonValue(value[key], `${label}.${key}`, ancestors),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return clone;
  } finally {
    ancestors.delete(value);
  }
}

/** Deep-clones a validated JSON object record. */
export function cloneJsonObject(value: UnknownInput, label = "metadata"): JsonObject {
  if (!isPlainObject(value)) {
    throw new TypeError(`${label} must be a plain object.`);
  }
  return cloneJsonValue(value, label) as JsonObject;
}
