import {
  type CanonicalIssue,
  type CheckerSummary,
  type DurationMs,
  type FileCount,
  type NonNegativeCount,
  type Occurrence,
  type RunSummary,
  type SerializedError,
  toFileCount,
  toNonNegativeCount,
} from "../types/index.ts";
import { assertArray } from "./internal.ts";

export interface SummaryExtras {
  readonly warnings?: NonNegativeCount;
  readonly totalFiles?: FileCount;
  readonly workers?: NonNegativeCount;
  readonly durationMs?: DurationMs;
}

export function deriveSummary(
  checkerSummaries: readonly CheckerSummary[],
  issues: readonly CanonicalIssue[],
  errors: readonly SerializedError[],
  suppressedIssues: readonly CanonicalIssue[],
  suppressedOccurrences: readonly Occurrence[],
  extra: SummaryExtras = {},
): RunSummary {
  assertArray(checkerSummaries, "checkerSummaries");
  assertArray(issues, "issues");
  assertArray(errors, "errors");
  assertArray(suppressedIssues, "suppressedIssues");
  assertArray(suppressedOccurrences, "suppressedOccurrences");

  const affectedFiles = new Set<string>();
  let occurrences = 0;
  for (const issue of issues) {
    occurrences += issue.occurrences.length;
    for (const occurrence of issue.occurrences) affectedFiles.add(occurrence.file);
  }

  return {
    checkers: toNonNegativeCount(checkerSummaries.length),
    issues: toNonNegativeCount(issues.length),
    occurrences: toNonNegativeCount(occurrences),
    affectedFiles: toFileCount(affectedFiles.size),
    errors: toNonNegativeCount(errors.length),
    warnings: extra.warnings ?? toNonNegativeCount(0),
    suppressedIssues: toNonNegativeCount(new Set(suppressedIssues.map((issue) => issue.id)).size),
    suppressedOccurrences: toNonNegativeCount(suppressedOccurrences.length),
    ...(extra.totalFiles !== undefined ? { totalFiles: extra.totalFiles } : {}),
    ...(extra.workers !== undefined ? { workers: extra.workers } : {}),
    ...(extra.durationMs !== undefined ? { durationMs: extra.durationMs } : {}),
  };
}
