import { createHash } from "node:crypto";
import { createLimiter } from "./concurrency/limit.js";
import { createExecutionPool } from "./workers/pool.js";

function targetFingerprint(files) {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file.path}\0${file.status}\0${file.contentHash ?? ""}\n`);
  }
  return hash.digest("hex");
}

function skippedOutcomeForUnit(unit, reason) {
  if (unit.kind === "relationship") {
    const summaries = [];
    if (unit.runParent) {
      summaries.push({
        name: unit.name,
        familyType: "relationship",
        ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
        description: unit.description,
        status: "skipped",
        issueIds: [],
        durationMs: 0,
        filesScanned: 0,
        reason,
      });
    }
    for (const child of unit.children) {
      summaries.push({
        name: child.name,
        parent: unit.name,
        familyType: "relationship",
        ...(child.doc !== undefined ? { doc: child.doc } : {}),
        description: child.description,
        status: "skipped",
        issueIds: [],
        durationMs: 0,
        filesScanned: 0,
        reason,
      });
    }
    return {
      summaries,
      issues: [],
      errors: [],
      warnings: [],
      diagnostics: [],
      suppressedIssues: [],
      suppressedOccurrences: [],
      cancelled: reason === "cancelled",
    };
  }

  return {
    summaries: [
      {
        name: unit.name,
        ...(unit.parent !== undefined ? { parent: unit.parent } : {}),
        ...(unit.familyType !== undefined ? { familyType: unit.familyType } : {}),
        ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
        description: unit.description,
        status: "skipped",
        issueIds: [],
        durationMs: 0,
        filesScanned: 0,
        reason,
      },
    ],
    issues: [],
    errors: [],
    warnings: [],
    diagnostics: [],
    suppressedIssues: [],
    suppressedOccurrences: [],
    cancelled: reason === "cancelled",
  };
}

export async function executeCheckers({
  executionUnits,
  targets,
  cwd,
  failFast,
  debug = false,
  concurrency,
  signal,
  onProgress,
  onEvent,
  version,
}) {
  const unitCount = executionUnits.length;
  if (unitCount === 0) {
    return {
      summaries: [],
      issues: [],
      errors: [],
      warnings: [],
      diagnostics: [],
      suppressedIssues: [],
      suppressedOccurrences: [],
      cancelled: signal.aborted,
      workersUsed: 0,
    };
  }

  const effectiveConcurrency = failFast ? 1 : Math.min(concurrency, unitCount);
  const fingerprintsByTarget = Object.fromEntries(
    Object.entries(targets).map(([name, files]) => [name, targetFingerprint(files)]),
  );

  const pool = createExecutionPool({
    maxWorkers: effectiveConcurrency,
    targetsByName: targets,
    fingerprintsByTarget,
    cwd,
    version,
  });

  const limit = createLimiter(effectiveConcurrency);
  const resultsByIndex = new Array(unitCount);
  let failFastTriggered = false;

  try {
    await Promise.all(
      executionUnits.map((unit, index) =>
        limit(async () => {
          if (signal.aborted) {
            const skipped = skippedOutcomeForUnit(unit, "cancelled");
            resultsByIndex[index] = skipped;
            for (const s of skipped.summaries) {
              onEvent?.({ type: "checker-end", checker: s.name, summary: s, workerId: 0 });
            }
            return;
          }
          if (failFastTriggered) {
            const skipped = skippedOutcomeForUnit(unit, "fail-fast");
            resultsByIndex[index] = skipped;
            for (const s of skipped.summaries) {
              onEvent?.({ type: "checker-end", checker: s.name, summary: s, workerId: 0 });
            }
            return;
          }

          const outcome = await pool.submit({
            unit,
            failFast,
            debug,
            signal,
            onProgress,
            onEvent,
          });
          resultsByIndex[index] = outcome;

          if (
            failFast &&
            outcome.summaries.some((item) => item.status === "failed" || item.status === "error")
          ) {
            failFastTriggered = true;
          }
        }),
      ),
    );
  } finally {
    await pool.destroy();
  }

  const summaries = [];
  const issues = [];
  const errors = [];
  const warnings = [];
  const diagnostics = [];
  const suppressedIssues = [];
  const suppressedOccurrences = [];
  let cancelled = false;

  for (const outcome of resultsByIndex) {
    if (!outcome) continue;
    summaries.push(...outcome.summaries);
    issues.push(...outcome.issues);
    errors.push(...outcome.errors);
    if (outcome.warnings) warnings.push(...outcome.warnings);
    diagnostics.push(...outcome.diagnostics);
    suppressedIssues.push(...outcome.suppressedIssues);
    suppressedOccurrences.push(...outcome.suppressedOccurrences);
    if (outcome.cancelled) cancelled = true;
  }

  return {
    summaries,
    issues,
    errors,
    warnings,
    diagnostics,
    suppressedIssues,
    suppressedOccurrences,
    cancelled,
    workersUsed: effectiveConcurrency,
  };
}
