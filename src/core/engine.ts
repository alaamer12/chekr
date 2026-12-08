import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { aggregateErrors, aggregateWarnings } from "../errors/index.ts";
import { aggregateIssues, deriveSummary, groupIssues } from "../model/index.ts";
import {
  type CheckerStatus,
  type CheckerSummary,
  type ExecutionTreeNode,
  type FamilyTreeMeta,
  type FileSnapshot,
  type RunOptionsPatch,
  type RunResult,
  type RunStatus,
  toAbsolutePath,
  toDurationMs,
  toFileCount,
  toNonNegativeCount,
  toWorkerCount,
} from "../types/index.ts";
import { loadConfig, resolveRunConfig } from "./config/index.ts";
import { executeCheckers } from "./execute.ts";
import { packageVersion } from "./package-version.ts";
import { resolveTargets } from "./targets/resolve-targets.ts";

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

function countUniqueTargetFiles(
  targets: Readonly<Record<string, readonly FileSnapshot[]>>,
): number {
  const seen = new Set<string>();
  for (const files of Object.values(targets)) {
    for (const file of files) seen.add(file.path);
  }
  return seen.size;
}

function buildSourceIndex(
  targets: Readonly<Record<string, readonly FileSnapshot[]>>,
): Readonly<Record<string, string>> {
  const index = new Map<string, string>();
  for (const files of Object.values(targets)) {
    for (const file of files) {
      if (file.status === "present" && !index.has(file.path)) {
        index.set(file.path, file.text);
      }
    }
  }
  return Object.fromEntries(index);
}

export async function run(options: RunOptionsPatch = {}): Promise<RunResult> {
  const startTime = performance.now();
  const debug = options.debug === true || process.env["CHEKR_DEBUG"] === "1";
  const cwd = toAbsolutePath(resolve(options.cwd ?? process.cwd()));
  const config = await loadConfig(cwd, options.configPath);
  const resolved = await resolveRunConfig(config, options);
  const controller = new AbortController();
  const abortFromExternal = (): void => controller.abort(options.signal?.reason);

  if (options.signal?.aborted) {
    abortFromExternal();
  } else {
    options.signal?.addEventListener("abort", abortFromExternal, { once: true });
  }

  try {
    const targets = await resolveTargets(config.targets, resolved.targets, {
      cwd,
      signal: controller.signal,
      onProgress: (update) => options.onProgress?.("targets", update),
    });

    const totalFiles = toFileCount(countUniqueTargetFiles(targets));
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
      targets,
      cwd,
      failFast: resolved.failFast,
      debug,
      concurrency: resolved.concurrency,
      signal: controller.signal,
      ...(options.onProgress !== undefined ? { onProgress: options.onProgress } : {}),
      ...(options.onEvent !== undefined ? { onEvent: options.onEvent } : {}),
      version: await packageVersion(),
    });

    const issues = aggregateIssues(executed.issues);
    const groups = groupIssues(issues, resolved.grouping);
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

    if (options.includeSources === true) {
      Object.defineProperty(result, "_sources", {
        value: buildSourceIndex(targets),
        enumerable: false,
      });
    }

    return result;
  } finally {
    options.signal?.removeEventListener("abort", abortFromExternal);
  }
}
