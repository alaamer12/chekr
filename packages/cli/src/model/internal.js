import { createHash } from "node:crypto";

export const SEVERITIES = new Set(["info", "warning", "error"]);

export function isRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function assertRecord(value, label) {
  if (!isRecord(value)) throw new TypeError(`${label} must be a plain object.`);
}

export function assertArray(value, label) {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array.`);
}

export function assertNonEmptyString(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
}

export function assertPositiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive safe integer.`);
  }
}

/**
 * Clone JSON-compatible checker data with sorted object keys. Rejecting values
 * that JSON cannot represent prevents metadata from creating ambiguous tuples.
 */
export function cloneJsonValue(value, label, ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`${label} must contain only finite numbers.`);
    return value;
  }
  if (typeof value !== "object") {
    throw new TypeError(`${label} must contain only JSON-compatible values.`);
  }
  if (ancestors.has(value)) throw new TypeError(`${label} must not contain circular references.`);

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry, index) => cloneJsonValue(entry, `${label}[${index}]`, ancestors));
    }
    assertRecord(value, label);
    const clone = {};
    for (const key of Object.keys(value).sort(compareStrings)) {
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

export function cloneMetadata(value, label) {
  assertRecord(value, label);
  return cloneJsonValue(value, label);
}

export function canonicalStringify(value) {
  return JSON.stringify(value);
}

export function compareStrings(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function deterministicId(prefix, identity) {
  const digest = createHash("sha256").update(canonicalStringify(identity)).digest("hex");
  return `${prefix}-${digest.slice(0, 24)}`;
}

export function occurrenceKey(occurrence) {
  return canonicalStringify(occurrence);
}

export function sortOccurrences(occurrences) {
  return [...occurrences].sort((left, right) =>
    compareStrings(occurrenceKey(left), occurrenceKey(right)),
  );
}

export function deduplicateOccurrences(occurrences) {
  const unique = new Map();
  for (const occurrence of occurrences) {
    const key = occurrenceKey(occurrence);
    if (!unique.has(key)) unique.set(key, occurrence);
  }
  return sortOccurrences([...unique.values()]);
}

export function sortedUniqueStrings(values) {
  return [...new Set(values)].sort(compareStrings);
}
