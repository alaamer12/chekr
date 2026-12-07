import { assertArray } from "./internal.js";

export function deriveSummary(
  checkerSummaries,
  issues,
  errors,
  suppressedIssues,
  suppressedOccurrences,
  extra = {},
) {
  assertArray(checkerSummaries, "checkerSummaries");
  assertArray(issues, "issues");
  assertArray(errors, "errors");
  assertArray(suppressedIssues, "suppressedIssues");
  assertArray(suppressedOccurrences, "suppressedOccurrences");

  const affectedFiles = new Set();
  let occurrences = 0;
  for (const issue of issues) {
    occurrences += issue.occurrences.length;
    for (const occurrence of issue.occurrences) affectedFiles.add(occurrence.file);
  }

  return {
    checkers: checkerSummaries.length,
    issues: issues.length,
    occurrences,
    affectedFiles: affectedFiles.size,
    errors: errors.length,
    warnings: extra.warnings ?? 0,
    suppressedIssues: new Set(suppressedIssues.map((issue) => issue.id)).size,
    suppressedOccurrences: suppressedOccurrences.length,
    ...extra,
  };
}
