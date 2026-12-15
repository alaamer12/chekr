import { performance } from "node:perf_hooks";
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
  type SingleExecutionUnit,
  type TargetFingerprint,
  toDurationMs,
  toFileCount,
  toNonNegativeCount,
  toTargetFingerprint,
  toWorkerId,
  type WorkerCount,
} from "../types/index.ts";
import { RunMemoryCache } from "./cache/run-memory.ts";
import type { ChekrIndexStore, FileResultEntry } from "./cache/sqlite-store.ts";
import { createLimiter } from "./concurrency/limit.ts";
import { hashString, stableStringify } from "./hash/fast-hash.ts";
import type { ResolvedIndexedTargets } from "./targets/resolve-targets.ts";
import type { IndexedFileEntry } from "./targets/snapshots.ts";
import type { UnitExecutionOutcome } from "./workers/messages.ts";
import { createExecutionPool, skippedOutcomeForUnit } from "./workers/pool.ts";

const SMALL_BATCH_INLINE_THRESHOLD = 8;

interface CachedPerFileOutcome {
  readonly issues: readonly CanonicalIssue[];
  readonly diagnostics: readonly Diagnostic[];
  readonly warnings: readonly ChekrWarning[];
  readonly suppressedIssues: readonly CanonicalIssue[];
  readonly suppressedOccurrences: readonly Occurrence[];
}

function targetFingerprintFromIndexed(entries: readonly IndexedFileEntry[]): TargetFingerprint {
  const parts: string[] = [];
  for (const entry of entries) {
    parts.push(entry.relativePath, "\0", entry.status, "\0", entry.contentHash ?? "", "\n");
  }
  return toTargetFingerprint(hashString(parts.join("")));
}

function targetFingerprintFromSnapshots(files: readonly FileSnapshot[]): TargetFingerprint {
  const parts: string[] = [];
  for (const file of files) {
    parts.push(file.path, "\0", file.status, "\0", file.contentHash ?? "", "\n");
  }
  return toTargetFingerprint(hashString(parts.join("")));
}

function unitL1CacheKey(
  unit: ExecutionUnit,
  version: PackageVersion,
  envFingerprint: string,
  fingerprintsByTarget: Readonly<Record<string, TargetFingerprint>>,
): string {
  if (unit.kind === "relationship") {
    return hashString(
      stableStringify({
        v: 4,
        version,
        envFingerprint,
        kind: unit.kind,
        name: unit.name,
        sourceHash: unit.sourceHash,
        parentParams: unit.parentParams,
        runParent: unit.runParent,
        target: unit.target,
        targetFp: fingerprintsByTarget[unit.target] ?? "",
        children: unit.children.map((c) => ({
          name: c.name,
          sourceHash: c.sourceHash,
          params: c.params,
          target: c.target,
          targetFp: fingerprintsByTarget[c.target] ?? "",
        })),
      }),
    );
  }
  return hashString(
    stableStringify({
      v: 4,
      version,
      envFingerprint,
      kind: unit.kind,
      name: unit.name,
      sourceHash: unit.sourceHash,
      params: unit.params,
      target: unit.target,
      targetFp: fingerprintsByTarget[unit.target] ?? "",
    }),
  );
}

function fileScopeCacheKey(
  unit: SingleExecutionUnit,
  version: PackageVersion,
  envFingerprint: string,
): string {
  // Multi-version content-addressed scope key (NO targetFingerprint!):
  // Survives `git checkout` / branch switches in BOTH directions!
  return hashString(
    stableStringify({
      v: 4,
      version,
      envFingerprint,
      name: unit.name,
      sourceHash: unit.sourceHash,
      params: unit.params,
    }),
  );
}

function isUnitCacheable(unit: ExecutionUnit, globalCacheEnabled: boolean): boolean {
  if (!globalCacheEnabled) return false;
  if (unit.cache === false) return false;
  if (unit.kind === "relationship") {
    return unit.children.every((child) => child.cache !== false);
  }
  return true;
}

function isOutcomeCacheable(outcome: UnitExecutionOutcome): boolean {
  if (outcome.cancelled || outcome.errors.length > 0) return false;
  return outcome.summaries.every((s) => s.status === "passed" || s.status === "failed");
}

function markCachedOutcome(outcome: UnitExecutionOutcome): UnitExecutionOutcome {
  return {
    ...outcome,
    summaries: outcome.summaries.map((s) => ({
      ...s,
      durationMs: toDurationMs(0),
      cached: true,
    })),
  };
}

function groupByFile(
  outcome: UnitExecutionOutcome,
  targetFiles: readonly string[],
): Map<string, CachedPerFileOutcome> {
  const issuesByFile = new Map<string, CanonicalIssue[]>();
  const diagsByFile = new Map<string, Diagnostic[]>();
  const warnsByFile = new Map<string, ChekrWarning[]>();
  const supIssuesByFile = new Map<string, CanonicalIssue[]>();
  const supOccsByFile = new Map<string, Occurrence[]>();

  for (const rel of targetFiles) {
    issuesByFile.set(rel, []);
    diagsByFile.set(rel, []);
    warnsByFile.set(rel, []);
    supIssuesByFile.set(rel, []);
    supOccsByFile.set(rel, []);
  }

  const primaryFileOfIssue = (issue: CanonicalIssue): string | undefined =>
    issue.occurrences[0]?.file;

  for (const issue of outcome.issues) {
    const f = primaryFileOfIssue(issue);
    if (f !== undefined) issuesByFile.get(f)?.push(issue);
  }
  for (const diag of outcome.diagnostics) {
    if (diag.file !== undefined) diagsByFile.get(diag.file)?.push(diag);
  }
  for (const warn of outcome.warnings) {
    if (warn.file !== undefined) warnsByFile.get(warn.file)?.push(warn);
  }
  for (const sup of outcome.suppressedIssues) {
    const f = primaryFileOfIssue(sup);
    if (f !== undefined) supIssuesByFile.get(f)?.push(sup);
  }
  for (const occ of outcome.suppressedOccurrences) {
    supOccsByFile.get(occ.file)?.push(occ);
  }

  const out = new Map<string, CachedPerFileOutcome>();
  for (const rel of targetFiles) {
    out.set(rel, {
      issues: issuesByFile.get(rel) ?? [],
      diagnostics: diagsByFile.get(rel) ?? [],
      warnings: warnsByFile.get(rel) ?? [],
      suppressedIssues: supIssuesByFile.get(rel) ?? [],
      suppressedOccurrences: supOccsByFile.get(rel) ?? [],
    });
  }
  return out;
}

export interface ExecuteCheckersOptions {
  readonly executionUnits: readonly ExecutionUnit[];
  readonly targets?: Readonly<Record<string, readonly FileSnapshot[]>>;
  readonly indexedTargets?: ResolvedIndexedTargets;
  readonly cwd: AbsolutePath;
  readonly failFast: boolean;
  readonly debug?: boolean;
  readonly cacheEnabled?: boolean;
  readonly envFingerprint?: string;
  readonly timeoutMs?: number;
  readonly store?: ChekrIndexStore;
  readonly memory?: RunMemoryCache;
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
    indexedTargets,
    cwd,
    failFast,
    debug = false,
    cacheEnabled = true,
    envFingerprint = "",
    timeoutMs,
    store,
    memory = new RunMemoryCache(),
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

  // Compute target fingerprints without reading unchanged files when `indexedTargets` is supplied!
  const fingerprintsByTarget: Readonly<Record<string, TargetFingerprint>> =
    indexedTargets !== undefined
      ? Object.fromEntries(
          Object.entries(indexedTargets.entriesByTarget).map(
            ([name, entries]) => [name, targetFingerprintFromIndexed(entries)] as const,
          ),
        )
      : Object.fromEntries(
          Object.entries(targets ?? {}).map(
            ([name, files]) => [name, targetFingerprintFromSnapshots(files)] as const,
          ),
        );

  const pool = createExecutionPool({
    maxWorkers: effectiveConcurrency,
    cwd,
    version,
    envFingerprint,
    ...(store !== undefined ? { store } : {}),
    memory,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });

  const limit = createLimiter(effectiveConcurrency);
  const resultsByIndex: Array<UnitExecutionOutcome | undefined> = new Array(unitCount);
  let failFastTriggered = false;

  const hydrateNeededTargets = async (
    unit: ExecutionUnit,
  ): Promise<Readonly<Record<string, readonly FileSnapshot[]>>> => {
    const names = new Set<string>([unit.target]);
    if (unit.kind === "relationship") {
      for (const child of unit.children) names.add(child.target);
    }
    const resolved: Record<string, readonly FileSnapshot[]> = {};
    await Promise.all(
      [...names].map(async (name) => {
        if (indexedTargets !== undefined) {
          resolved[name] = await indexedTargets.hydrateTarget(name);
        } else {
          resolved[name] = targets?.[name] ?? [];
        }
      }),
    );
    return resolved;
  };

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

          const canCacheUnit = isUnitCacheable(unit, cacheEnabled) && store !== undefined;
          const l1Key = canCacheUnit
            ? unitL1CacheKey(unit, version, envFingerprint, fingerprintsByTarget)
            : "";

          // --- LAYER 1: Engine-Level Unit Outcome Cache (0 Workers, 0 File Reads!) ---
          if (canCacheUnit && store !== undefined) {
            const cachedRaw = store.getUnitOutcome(l1Key);
            if (cachedRaw !== undefined) {
              try {
                const parsed = JSON.parse(cachedRaw) as UnitExecutionOutcome;
                const hitOutcome = markCachedOutcome(parsed);
                resultsByIndex[index] = hitOutcome;
                for (const s of hitOutcome.summaries) {
                  onEvent?.({
                    type: "checker-end",
                    checker: s.name,
                    summary: s,
                    workerId: toWorkerId(0),
                  });
                }
                if (
                  failFast &&
                  hitOutcome.summaries.some(
                    (item) => item.status === "failed" || item.status === "error",
                  )
                ) {
                  failFastTriggered = true;
                }
                return;
              } catch {
                // Corrupt cached JSON; fall through to recompute.
              }
            }
          }

          // --- LAYER 2: True Per-File Incremental Cache for `scope: "file"` Checkers ---
          if (
            canCacheUnit &&
            store !== undefined &&
            unit.kind === "single" &&
            unit.scope === "file" &&
            indexedTargets !== undefined
          ) {
            const startTime = performance.now();
            const allEntries = indexedTargets.entriesByTarget[unit.target] ?? [];
            const presentEntries = allEntries.filter(
              (
                e,
              ): e is IndexedFileEntry & {
                readonly contentHash: NonNullable<IndexedFileEntry["contentHash"]>;
              } => e.status === "present" && e.contentHash !== null,
            );
            const scopeKey = fileScopeCacheKey(unit, version, envFingerprint);
            const cachedMap = store.getFileResultsBatch(
              scopeKey,
              presentEntries.map((e) => ({ relPath: e.relativePath, contentHash: e.contentHash })),
            );

            const uncachedEntries: IndexedFileEntry[] = [];
            const cachedIssues: CanonicalIssue[] = [];
            const cachedDiagnostics: Diagnostic[] = [];
            const cachedWarnings: ChekrWarning[] = [];
            const cachedSupIssues: CanonicalIssue[] = [];
            const cachedSupOccs: Occurrence[] = [];

            for (const entry of allEntries) {
              if (entry.status !== "present" || entry.contentHash === null) {
                uncachedEntries.push(entry);
                continue;
              }
              const rawHit = cachedMap.get(entry.relativePath);
              if (rawHit === undefined) {
                uncachedEntries.push(entry);
                continue;
              }
              try {
                const parsedFile = JSON.parse(rawHit) as CachedPerFileOutcome;
                cachedIssues.push(...parsedFile.issues);
                cachedDiagnostics.push(...parsedFile.diagnostics);
                cachedWarnings.push(...parsedFile.warnings);
                cachedSupIssues.push(...parsedFile.suppressedIssues);
                cachedSupOccs.push(...parsedFile.suppressedOccurrences);
              } catch {
                uncachedEntries.push(entry);
              }
            }

            if (uncachedEntries.length === 0) {
              // 100% Per-File Cache Hit (e.g. switched back to previous Git branch!)
              const durationMs = toDurationMs(performance.now() - startTime);
              const summary: CheckerSummary = {
                name: unit.name,
                ...(unit.parent !== undefined ? { parent: unit.parent } : {}),
                ...(unit.familyType !== undefined ? { familyType: unit.familyType } : {}),
                ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
                description: unit.description,
                status: cachedIssues.length > 0 ? "failed" : "passed",
                issueIds: cachedIssues.map((i) => i.id),
                durationMs,
                filesScanned: toFileCount(presentEntries.length),
                cached: true,
              };
              const mergedOutcome: UnitExecutionOutcome = {
                summaries: [summary],
                issues: cachedIssues,
                errors: [],
                warnings: cachedWarnings,
                diagnostics: cachedDiagnostics,
                suppressedIssues: cachedSupIssues,
                suppressedOccurrences: cachedSupOccs,
                cancelled: false,
              };
              store.setUnitOutcome(
                l1Key,
                unit.name,
                fingerprintsByTarget[unit.target] ?? "",
                JSON.stringify(mergedOutcome),
              );
              resultsByIndex[index] = mergedOutcome;
              onEvent?.({
                type: "checker-end",
                checker: unit.name,
                summary,
                workerId: toWorkerId(0),
              });
              if (failFast && summary.status === "failed") failFastTriggered = true;
              return;
            }

            if (cachedMap.size > 0) {
              // Partial incremental run: hydrate & scan ONLY the changed/uncached files!
              const subsetSnapshots = await indexedTargets.hydrateSubset(
                unit.target,
                uncachedEntries,
              );
              const subsetFingerprint = targetFingerprintFromSnapshots(subsetSnapshots);
              const partialOutcome = await pool.submit({
                unit,
                targetsByName: { [unit.target]: subsetSnapshots },
                fingerprintsByTarget: { [unit.target]: subsetFingerprint },
                failFast,
                debug,
                cacheEnabled,
                forceInline:
                  unit.isolation !== "process" &&
                  uncachedEntries.length <= SMALL_BATCH_INLINE_THRESHOLD,
                signal,
                ...(onProgress !== undefined ? { onProgress } : {}),
                ...(onEvent !== undefined ? { onEvent } : {}),
              });

              if (isOutcomeCacheable(partialOutcome)) {
                const uncachedPresent = uncachedEntries.filter(
                  (e) => e.status === "present" && e.contentHash !== null,
                );
                const grouped = groupByFile(
                  partialOutcome,
                  uncachedPresent.map((e) => e.relativePath),
                );
                const toStore: FileResultEntry[] = [];
                for (const entry of uncachedPresent) {
                  if (entry.contentHash === null) continue;
                  const fileOut = grouped.get(entry.relativePath);
                  if (fileOut !== undefined) {
                    toStore.push({
                      relPath: entry.relativePath,
                      contentHash: entry.contentHash,
                      outcomeJson: JSON.stringify(fileOut),
                    });
                  }
                }
                store.setFileResultsBatch(scopeKey, toStore);
              }

              const mergedIssues = [...cachedIssues, ...partialOutcome.issues];
              const mergedDiagnostics = [...cachedDiagnostics, ...partialOutcome.diagnostics];
              const mergedWarnings = [...cachedWarnings, ...partialOutcome.warnings];
              const mergedSupIssues = [...cachedSupIssues, ...partialOutcome.suppressedIssues];
              const mergedSupOccs = [...cachedSupOccs, ...partialOutcome.suppressedOccurrences];
              const partialSummary = partialOutcome.summaries[0];
              const durationMs = toDurationMs(performance.now() - startTime);
              const mergedSummary: CheckerSummary = {
                name: unit.name,
                ...(unit.parent !== undefined ? { parent: unit.parent } : {}),
                ...(unit.familyType !== undefined ? { familyType: unit.familyType } : {}),
                ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
                description: unit.description,
                status:
                  partialSummary?.status === "error"
                    ? "error"
                    : partialOutcome.cancelled
                      ? "skipped"
                      : mergedIssues.length > 0
                        ? "failed"
                        : "passed",
                issueIds: mergedIssues.map((i) => i.id),
                durationMs,
                filesScanned: toFileCount(presentEntries.length),
                ...(partialSummary?.reason !== undefined ? { reason: partialSummary.reason } : {}),
              };
              const mergedOutcome: UnitExecutionOutcome = {
                summaries: [mergedSummary],
                issues: mergedIssues,
                errors: partialOutcome.errors,
                warnings: mergedWarnings,
                diagnostics: mergedDiagnostics,
                suppressedIssues: mergedSupIssues,
                suppressedOccurrences: mergedSupOccs,
                cancelled: partialOutcome.cancelled,
              };
              if (isOutcomeCacheable(mergedOutcome)) {
                store.setUnitOutcome(
                  l1Key,
                  unit.name,
                  fingerprintsByTarget[unit.target] ?? "",
                  JSON.stringify(mergedOutcome),
                );
              }
              resultsByIndex[index] = mergedOutcome;
              if (
                failFast &&
                (mergedSummary.status === "failed" || mergedSummary.status === "error")
              ) {
                failFastTriggered = true;
              }
              return;
            }
          }

          // --- Full Unit Execution (Cache Miss) ---
          const unitTargets = await hydrateNeededTargets(unit);
          const totalUnitFiles = Object.values(unitTargets).reduce(
            (sum, list) => sum + list.length,
            0,
          );
          // Avoid paying V8 worker startup cost when only a tiny handful of files need checking
          const forceInline =
            unit.isolation === "worker" &&
            unitCount === 1 &&
            totalUnitFiles <= SMALL_BATCH_INLINE_THRESHOLD;

          const outcome = await pool.submit({
            unit,
            targetsByName: unitTargets,
            fingerprintsByTarget,
            failFast,
            debug,
            cacheEnabled,
            forceInline,
            signal,
            ...(onProgress !== undefined ? { onProgress } : {}),
            ...(onEvent !== undefined ? { onEvent } : {}),
          });
          resultsByIndex[index] = outcome;

          // Commit L1 & L2 results cleanly on Main Thread
          if (canCacheUnit && store !== undefined && isOutcomeCacheable(outcome)) {
            store.setUnitOutcome(
              l1Key,
              unit.name,
              fingerprintsByTarget[unit.target] ?? "",
              JSON.stringify(outcome),
            );
            if (unit.kind === "single" && unit.scope === "file") {
              const scopeKey = fileScopeCacheKey(unit, version, envFingerprint);
              const targetSnaps = unitTargets[unit.target] ?? [];
              const presentSnaps = targetSnaps.filter((f) => f.status === "present");
              const grouped = groupByFile(
                outcome,
                presentSnaps.map((f) => f.path),
              );
              const entries: FileResultEntry[] = [];
              for (const snap of presentSnaps) {
                const fileOut = grouped.get(snap.path);
                if (fileOut !== undefined) {
                  entries.push({
                    relPath: snap.path,
                    contentHash: snap.contentHash,
                    outcomeJson: JSON.stringify(fileOut),
                  });
                }
              }
              store.setFileResultsBatch(scopeKey, entries);
            }
          }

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
    workersUsed: toNonNegativeCount(
      pool.activeWorkersSpawned > 0 ? pool.activeWorkersSpawned : effectiveConcurrency,
    ),
  };
}
