import { applySuppression, normalizeCheckerResult } from "../model/index.js";
import { createCheckerCache } from "./cache/checker-cache.js";

function targetFingerprint(files) {
  return files.map((file) => `${file.path}\0${file.status}\0${file.contentHash ?? ""}`).join("\n");
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function errorStack(error) {
  return error instanceof Error ? error.stack : undefined;
}

export async function executeCheckers({
  checkers,
  targets,
  cwd,
  failFast,
  signal,
  onProgress,
  version,
}) {
  const summaries = [];
  const issues = [];
  const errors = [];
  const diagnostics = [];
  const suppressedIssues = [];
  const suppressedOccurrences = [];
  let cancelled = false;

  for (let index = 0; index < checkers.length; index += 1) {
    const checker = checkers[index];

    if (signal.aborted) {
      cancelled = true;
      summaries.push({
        name: checker.name,
        status: "skipped",
        issueIds: [],
        reason: "cancelled",
      });
      continue;
    }

    const files = targets[checker.target] ?? [];
    const filesByPath = new Map(files.map((file) => [file.path, file]));
    const cache = createCheckerCache({
      cwd,
      checkerName: checker.name,
      checkerSourceHash: checker.sourceHash,
      params: checker.params,
      targetName: checker.target,
      targetFingerprint: targetFingerprint(files),
      version,
    });
    const progress = (update) => onProgress?.(checker.name, update);
    const input = {
      cwd,
      files,
      params: checker.params,
      signal,
      progress,
      cache,
    };

    let prepared;
    let summary;

    try {
      prepared = checker.definition.prepare ? await checker.definition.prepare(input) : undefined;

      const rawResult = await checker.definition.run({ ...input, prepared });
      const normalized = normalizeCheckerResult(checker.name, rawResult);
      const suppressed = applySuppression(normalized.issues, filesByPath, "@chekr-ignore");

      issues.push(...suppressed.issues);
      diagnostics.push(
        ...normalized.diagnostics.map((diagnostic) => ({ ...diagnostic, checker: checker.name })),
        ...suppressed.diagnostics.map((diagnostic) => ({ ...diagnostic, checker: checker.name })),
      );
      suppressedIssues.push(...suppressed.suppressedIssues);
      suppressedOccurrences.push(...suppressed.suppressedOccurrences);

      summary = {
        name: checker.name,
        status: suppressed.issues.length > 0 ? "failed" : "passed",
        issueIds: suppressed.issues.map((issue) => issue.id),
      };
    } catch (error) {
      if (signal.aborted) {
        cancelled = true;
        summary = {
          name: checker.name,
          status: "skipped",
          issueIds: [],
          reason: "cancelled",
        };
      } else {
        errors.push({
          checker: checker.name,
          message: errorMessage(error),
          stack: errorStack(error),
        });
        summary = {
          name: checker.name,
          status: "error",
          issueIds: [],
        };
      }
    } finally {
      if (checker.definition.dispose) {
        try {
          await checker.definition.dispose(prepared);
        } catch (error) {
          if (!signal.aborted) {
            errors.push({
              checker: checker.name,
              message: `dispose failed: ${errorMessage(error)}`,
              stack: errorStack(error),
            });
            if (summary) summary.status = "error";
          }
        }
      }
    }

    summaries.push(summary);

    if (failFast && (summary.status === "failed" || summary.status === "error")) {
      for (let remaining = index + 1; remaining < checkers.length; remaining += 1) {
        summaries.push({
          name: checkers[remaining].name,
          status: "skipped",
          issueIds: [],
          reason: "fail-fast",
        });
      }
      break;
    }
  }

  return {
    summaries,
    issues,
    errors,
    diagnostics,
    suppressedIssues,
    suppressedOccurrences,
    cancelled,
  };
}
