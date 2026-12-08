import { createHash } from "node:crypto";
import {
  type AbsolutePath,
  type CanonicalIssue,
  type CheckerName,
  type CheckerSummary,
  type ChekrWarning,
  type Diagnostic,
  type ExecutionUnit,
  type FileSnapshot,
  type NonNegativeCount,
  type Occurrence,
  type PackageVersion,
  type ProgressUpdate,
  type RunEvent,
  type SerializedError,
  type SkipReason,
  type TargetFingerprint,
  toDurationMs,
  toFileCount,
  toNonNegativeCount,
  toTargetFingerprint,
  toWorkerId,
  type WorkerCount,
} from "../types/index.ts";
import { createLimiter } from "./concurrency/limit.ts";
import type { UnitExecutionOutcome } from "./workers/messages.ts";
import { createExecutionPool } from "./workers/pool.ts";

function targetFingerprint(files: readonly FileSnapshot[]): TargetFingerprint {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(`${file.path}\0${file.status}\0${file.contentHash ?? ""}\n`);
  }
  return toTargetFingerprint(hash.digest("hex"));
}

function skippedOutcomeForUnit(unit: ExecutionUnit, reason: SkipReason): UnitExecutionOutcome {
  if (unit.kind === "relationship") {
    const summaries: CheckerSummary[] = [];
    if (unit.runParent) {
      summaries.push({
        name: unit.name,
        familyType: "relationship",
        ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
        description: unit.description,
        status: "skipped",
        issueIds: [],
        durationMs: toDurationMs(0),
        filesScanned: toFileCount(0),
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
        durationMs: toDurationMs(0),
        filesScanned: toFileCount(0),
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
        durationMs: toDurationMs(0),
        filesScanned: toFileCount(0),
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

export interface ExecuteCheckersOptions {
  readonly executionUnits: readonly ExecutionUnit[];
  readonly targets: Readonly<Record<string, readonly FileSnapshot[]>>;
  readonly cwd: AbsolutePath;
  readonly failFast: boolean;
  readonly debug?: boolean;
  readonly concurrency: WorkerCount;
  readonly signal: AbortSignal;
  readonly onProgress?: (checker: CheckerName, update: ProgressUpdate) => void;
  readonly onEvent?: (event: RunEvent) => void;
  readonly version: PackageVersion;
}

export interface ExecuteCheckersResult extends UnitExecutionOutcome {
  readonly workersUsed: NonNegativeCount;
}

export async function executeCheckers(
  options: ExecuteCheckersOptions,
): Promise<ExecuteCheckersResult> {
  const {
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
  } = options;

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
      workersUsed: toNonNegativeCount(0),
    };
  }

  const effectiveConcurrency = failFast ? 1 : Math.min(concurrency, unitCount);
  const fingerprintsByTarget = Object.fromEntries(
    Object.entries(targets).map(([name, files]) => [name, targetFingerprint(files)] as const),
  );

  const pool = createExecutionPool({
    maxWorkers: effectiveConcurrency,
    targetsByName: targets,
    fingerprintsByTarget,
    cwd,
    version,
  });

  const limit = createLimiter(effectiveConcurrency);
  const resultsByIndex: Array<UnitExecutionOutcome | undefined> = new Array(unitCount);
  let failFastTriggered = false;

  try {
    await Promise.all(
      executionUnits.map((unit, index) =>
        limit(async () => {
          if (signal.aborted) {
            const skipped = skippedOutcomeForUnit(unit, "cancelled");
            resultsByIndex[index] = skipped;
            for (const s of skipped.summaries) {
              onEvent?.({
                type: "checker-end",
                checker: s.name,
                summary: s,
                workerId: toWorkerId(0),
              });
            }
            return;
          }
          if (failFastTriggered) {
            const skipped = skippedOutcomeForUnit(unit, "fail-fast");
            resultsByIndex[index] = skipped;
            for (const s of skipped.summaries) {
              onEvent?.({
                type: "checker-end",
                checker: s.name,
                summary: s,
                workerId: toWorkerId(0),
              });
            }
            return;
          }

          const outcome = await pool.submit({
            unit,
            failFast,
            debug,
            signal,
            ...(onProgress !== undefined ? { onProgress } : {}),
            ...(onEvent !== undefined ? { onEvent } : {}),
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

  const summaries: CheckerSummary[] = [];
  const issues: CanonicalIssue[] = [];
  const errors: SerializedError[] = [];
  const warnings: ChekrWarning[] = [];
  const diagnostics: Diagnostic[] = [];
  const suppressedIssues: CanonicalIssue[] = [];
  const suppressedOccurrences: Occurrence[] = [];
  let cancelled = false;

  for (const outcome of resultsByIndex) {
    if (outcome === undefined) continue;
    summaries.push(...outcome.summaries);
    issues.push(...outcome.issues);
    errors.push(...outcome.errors);
    warnings.push(...outcome.warnings);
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
    workersUsed: toNonNegativeCount(effectiveConcurrency),
  };
}
