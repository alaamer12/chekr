import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { aggregateErrors, aggregateWarnings } from "../errors/index.ts";
import { aggregateIssues, deriveSummary, groupIssues } from "../model/index.ts";
import {
  type CheckerStatus,
  type CheckerSummary,
  type ExecutionTreeNode,
  type FamilyTreeMeta,
  type RunOptionsPatch,
  type RunResult,
  type RunStatus,
  toAbsolutePath,
  toDurationMs,
  toFileCount,
  toNonNegativeCount,
  toWorkerCount,
} from "../types/index.ts";
import { computeEnvDepsFingerprint } from "./cache/env-fingerprint.ts";
import { RunMemoryCache } from "./cache/run-memory.ts";
import { ChekrIndexStore } from "./cache/sqlite-store.ts";
import { loadConfig, resolveRunConfig } from "./config/index.ts";
import { executeCheckers } from "./execute.ts";
import { initFastHash } from "./hash/fast-hash.ts";
import { packageVersion } from "./package-version.ts";
import { resolveIndexedTargets } from "./targets/resolve-targets.ts";
import type { IndexedFileEntry } from "./targets/snapshots.ts";

function buildExecutionTree(
  familyTrees: readonly FamilyTreeMeta[],
  summaries: readonly CheckerSummary[],
): readonly ExecutionTreeNode[] {
  const byName = new Map(summaries.map((item) => [item.name, item] as const));
  return familyTrees.map((family): ExecutionTreeNode => {
    if (family.children.length === 0) {
      const summary = byName.get(family.name);
      return {
        name: family.name,
        ...(family.doc !== undefined ? { doc: family.doc } : {}),
        language: family.language,
        description: family.description,
        status: summary?.status ?? "skipped",
        durationMs: summary?.durationMs ?? toDurationMs(0),
        issueCount: toNonNegativeCount(summary?.issueIds.length ?? 0),
        filesScanned: summary?.filesScanned ?? toFileCount(0),
        children: [],
      };
    }

    const childNodes = family.children.map((child) => {
      const summary = byName.get(child.name);
      return {
        name: child.name,
        localName: child.localName,
        ...(child.doc !== undefined ? { doc: child.doc } : {}),
        description: child.description,
        status: summary?.status ?? ("skipped" as const),
        durationMs: summary?.durationMs ?? toDurationMs(0),
        issueCount: toNonNegativeCount(summary?.issueIds.length ?? 0),
        filesScanned: summary?.filesScanned ?? toFileCount(0),
        ...(summary?.reason !== undefined ? { reason: summary.reason } : {}),
      };
    });

    const parentSummary = byName.get(family.name);
    const allStatuses: CheckerStatus[] = [
      ...(parentSummary !== undefined ? [parentSummary.status] : []),
      ...childNodes.map((child) => child.status),
    ];
    let status: CheckerStatus = "passed";
    if (allStatuses.includes("error")) status = "error";
    else if (allStatuses.includes("failed")) status = "failed";
    else if (allStatuses.every((s) => s === "skipped")) status = "skipped";

    const durationMs = toDurationMs(
      family.familyType === "relationship"
        ? childNodes.reduce((sum, child) => sum + child.durationMs, parentSummary?.durationMs ?? 0)
        : Math.max(parentSummary?.durationMs ?? 0, ...childNodes.map((child) => child.durationMs)),
    );
    const issueCount = toNonNegativeCount(
      (parentSummary?.issueIds.length ?? 0) +
        childNodes.reduce((sum, child) => sum + child.issueCount, 0),
    );

    return {
      name: family.name,
      ...(family.doc !== undefined ? { doc: family.doc } : {}),
      language: family.language,
      description: family.description,
      ...(family.familyType !== undefined ? { familyType: family.familyType } : {}),
      status,
      durationMs,
      issueCount,
      children: childNodes,
    };
  });
}

function countUniqueIndexedFiles(
  entriesByTarget: Readonly<Record<string, readonly IndexedFileEntry[]>>,
): number {
  const seen = new Set<string>();
  for (const files of Object.values(entriesByTarget)) {
    for (const file of files) seen.add(file.relativePath);
  }
  return seen.size;
}

export async function run(options: RunOptionsPatch = {}): Promise<RunResult> {
  const startTime = performance.now();
  await initFastHash();

  const debug = options.debug === true || process.env["CHEKR_DEBUG"] === "1";
  const cwd = toAbsolutePath(resolve(options.cwd ?? process.cwd()));

  // Load config + compute lockfile envFingerprint concurrently
  const [config, envFingerprint] = await Promise.all([
    loadConfig(cwd, options.configPath),
    computeEnvDepsFingerprint(cwd),
  ]);

  const cacheEnabled = (options.cache ?? config.cache ?? true) !== false;
  const store = cacheEnabled ? await ChekrIndexStore.open(cwd) : undefined;
  const runMemory = new RunMemoryCache();

  const controller = new AbortController();
  const abortFromExternal = (): void => controller.abort(options.signal?.reason);

  if (options.signal?.aborted) {
    abortFromExternal();
  } else {
    options.signal?.addEventListener("abort", abortFromExternal, { once: true });
  }

  try {
    // Use stat-verified SQLite checker_meta so warm runs NEVER import @babel/parser or heavy deps!
    const resolved = await resolveRunConfig(config, options, {
      ...(store !== undefined ? { store, lazyMeta: true } : {}),
      envFingerprint,
    });

    const indexedTargets = await resolveIndexedTargets(config.targets, resolved.targets, {
      cwd,
      signal: controller.signal,
      ...(store !== undefined ? { store } : {}),
      onProgress: (update) => options.onProgress?.("targets", update),
    });

    const totalFiles = toFileCount(countUniqueIndexedFiles(indexedTargets.entriesByTarget));
    const workers = toWorkerCount(
      Math.min(resolved.concurrency, Math.max(1, resolved.executionUnits.length)),
    );

    options.onEvent?.({
      type: "run-start",
      families: resolved.familyTrees,
      totalTasks: toNonNegativeCount(resolved.checkers.length),
      totalFiles,
      workers,
      isolation: resolved.isolation,
    });

    const executed = await executeCheckers({
      executionUnits: resolved.executionUnits,
      indexedTargets,
      cwd,
      failFast: resolved.failFast,
      debug,
      cacheEnabled,
      envFingerprint,
      ...(resolved.timeoutMs !== undefined ? { timeoutMs: resolved.timeoutMs } : {}),
      ...(store !== undefined ? { store } : {}),
      memory: runMemory,
      concurrency: resolved.concurrency,
      signal: controller.signal,
      ...(options.onProgress !== undefined ? { onProgress: options.onProgress } : {}),
      ...(options.onEvent !== undefined ? { onEvent: options.onEvent } : {}),
      version: await packageVersion(),
    });

    const issues = aggregateIssues(executed.issues);
    const groups = groupIssues(issues, resolved.grouping, { alreadyAggregated: true });
    const errors = aggregateErrors(executed.errors, { includeInternal: debug });
    const warnings = aggregateWarnings([...resolved.warnings, ...executed.warnings], {
      includeInternal: debug,
    });
    const durationMs = toDurationMs(performance.now() - startTime);
    const tree = buildExecutionTree(resolved.familyTrees, executed.summaries);
    const summary = deriveSummary(
      executed.summaries,
      issues,
      errors,
      executed.suppressedIssues,
      executed.suppressedOccurrences,
      {
        warnings: toNonNegativeCount(warnings.length),
        totalFiles,
        workers: executed.workersUsed,
        durationMs,
      },
    );
    const cancelled = executed.cancelled || controller.signal.aborted;
    const passed = !cancelled && issues.length === 0 && errors.length === 0;
    const status: RunStatus = cancelled ? "cancelled" : passed ? "passed" : "failed";

    options.onEvent?.({
      type: "run-end",
      status,
      summary,
      tree,
    });

    const result: RunResult = {
      schemaVersion: 3,
      status,
      passed,
      summary,
      tree,
      checkers: executed.summaries,
      issues,
      groups,
      errors,
      warnings,
      diagnostics: executed.diagnostics,
    };

    if (options.includeSources === true && issues.length > 0) {
      const affectedPaths = new Set<string>();
      for (const issue of issues) {
        for (const occ of issue.occurrences) affectedPaths.add(occ.file);
      }
      const sourceIndex = await indexedTargets.hydratePaths(affectedPaths);
      Object.defineProperty(result, "_sources", {
        value: sourceIndex,
        enumerable: false,
      });
    } else if (options.includeSources === true) {
      Object.defineProperty(result, "_sources", {
        value: {},
        enumerable: false,
      });
    }

    return result;
  } finally {
    runMemory.clear();
    if (store !== undefined) {
      await store.close();
    }
    options.signal?.removeEventListener("abort", abortFromExternal);
  }
}
