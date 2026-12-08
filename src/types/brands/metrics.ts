import {
  type Brand,
  isNonNegativeIntNumber,
  isPositiveIntNumber,
  type NonNegativeIntNumber,
  type PositiveIntNumber,
  toNonNegativeIntNumber,
  toPositiveIntNumber,
  type UnknownInput,
} from "../primitives/index.ts";

/** 1-based source line number. */
export type LineNumber = PositiveIntNumber & Brand<"LineNumber">;

/** 1-based source column number. */
export type ColumnNumber = PositiveIntNumber & Brand<"ColumnNumber">;

/** Elapsed execution time in whole milliseconds (>= 0). */
export type DurationMs = NonNegativeIntNumber & Brand<"DurationMs">;

/** Positive parallel worker/process count (>= 1). */
export type WorkerCount = PositiveIntNumber & Brand<"WorkerCount">;

/** Concurrency configuration setting: `"auto"` or explicit positive worker count. */
export type ConcurrencySetting = "auto" | WorkerCount;

/** Non-negative worker/runner identifier (`0` for inline, `1..N` for pool workers). */
export type WorkerId = NonNegativeIntNumber & Brand<"WorkerId">;

/** Non-negative count of scanned/affected files. */
export type FileCount = NonNegativeIntNumber & Brand<"FileCount">;

/** Non-negative count of logical issues, occurrences, errors, or warnings. */
export type NonNegativeCount = NonNegativeIntNumber & Brand<"NonNegativeCount">;

export function toLineNumber(value: UnknownInput, label = "line"): LineNumber {
  return toPositiveIntNumber(value, label) as LineNumber;
}

export function toColumnNumber(value: UnknownInput, label = "column"): ColumnNumber {
  return toPositiveIntNumber(value, label) as ColumnNumber;
}

export function toDurationMs(value: UnknownInput): DurationMs {
  const rounded =
    typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : value;
  return toNonNegativeIntNumber(rounded, "durationMs") as DurationMs;
}

export function isWorkerCount(value: UnknownInput): value is WorkerCount {
  return isPositiveIntNumber(value);
}

export function toWorkerCount(value: UnknownInput, label = "concurrency"): WorkerCount {
  return toPositiveIntNumber(value, label) as WorkerCount;
}

export function toWorkerId(value: UnknownInput): WorkerId {
  return toNonNegativeIntNumber(value, "workerId") as WorkerId;
}

export function toFileCount(value: UnknownInput): FileCount {
  return toNonNegativeIntNumber(value, "fileCount") as FileCount;
}

export function toNonNegativeCount(value: UnknownInput): NonNegativeCount {
  return (
    isNonNegativeIntNumber(value) ? value : toNonNegativeIntNumber(value, "count")
  ) as NonNegativeCount;
}
