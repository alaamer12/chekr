/** Deliberate "any boolean" marker. */
export type PlainBoolean = boolean;

/** Built-in runtime guard for `PlainBoolean`. */
export function isPlainBoolean(value: unknown): value is PlainBoolean {
  return typeof value === "boolean";
}
