import { createHash } from "node:crypto";
import {
  cloneJsonObject,
  cloneJsonValue,
  isNonEmptyString,
  isPlainObject,
  isPositiveIntNumber,
  isSeverity,
  type JsonObject,
  type JsonValue,
  type NonEmptyString,
  type Occurrence,
  type OpaqueRecord,
  type PositiveIntNumber,
} from "../types/index.ts";

export { cloneJsonValue, isSeverity };

export function isRecord(value: unknown): value is OpaqueRecord {
  return isPlainObject(value);
}

export function assertRecord(value: unknown, label: string): asserts value is OpaqueRecord {
  if (!isRecord(value)) throw new TypeError(`${label} must be a plain object.`);
}

export function assertArray(value: unknown, label: string): asserts value is readonly unknown[] {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array.`);
}

export function assertNonEmptyString(
  value: unknown,
  label: string,
): asserts value is NonEmptyString {
  if (!isNonEmptyString(value)) {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
}

export function assertPositiveInteger(
  value: unknown,
  label: string,
): asserts value is PositiveIntNumber {
  if (!isPositiveIntNumber(value)) {
    throw new TypeError(`${label} must be a positive safe integer.`);
  }
}

export function cloneMetadata(value: unknown, label: string): JsonObject {
  return cloneJsonObject(value, label);
}

export function canonicalStringify(value: unknown): string {
  return JSON.stringify(value);
}

export function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function deterministicId(prefix: string, identity: JsonValue): string {
  const digest = createHash("sha256").update(canonicalStringify(identity)).digest("hex");
  return `${prefix}-${digest.slice(0, 24)}`;
}

export function occurrenceKey(occurrence: Occurrence): string {
  return canonicalStringify(occurrence);
}

export function sortOccurrences(occurrences: readonly Occurrence[]): readonly Occurrence[] {
  return [...occurrences].sort((left, right) =>
    compareStrings(occurrenceKey(left), occurrenceKey(right)),
  );
}

export function deduplicateOccurrences(occurrences: readonly Occurrence[]): readonly Occurrence[] {
  const unique = new Map<string, Occurrence>();
  for (const occurrence of occurrences) {
    const key = occurrenceKey(occurrence);
    if (!unique.has(key)) unique.set(key, occurrence);
  }
  return sortOccurrences([...unique.values()]);
}

export function sortedUniqueStrings(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort(compareStrings);
}
