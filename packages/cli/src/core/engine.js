import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { aggregateErrors } from "../errors/index.js";
import { aggregateIssues, deriveSummary, groupIssues } from "../model/index.js";
import { loadConfig, resolveRunConfig } from "./config/index.js";
import { executeCheckers } from "./execute.js";
import { packageVersion } from "./package-version.js";
import { resolveTargets } from "./targets/resolve-targets.js";

function buildExecutionTree(familyTrees, summaries) {
  const byName = new Map(summaries.map((item) => [item.name, item]));
  return familyTrees.map((family) => {
    if (family.children.length === 0) {
      const summary = byName.get(family.name);
      return {
        name: family.name,
        ...(family.doc !== undefined ? { doc: family.doc } : {}),
        ...(family.language !== undefined ? { language: family.language } : {}),
        description: family.description,
        status: summary?.status ?? "skipped",
        durationMs: summary?.durationMs ?? 0,
        issueCount: summary?.issueIds.length ?? 0,
        filesScanned: summary?.filesScanned ?? 0,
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
        status: summary?.status ?? "skipped",
        durationMs: summary?.durationMs ?? 0,
        issueCount: summary?.issueIds.length ?? 0,
        filesScanned: summary?.filesScanned ?? 0,
        ...(summary?.reason !== undefined ? { reason: summary.reason } : {}),
      };
    });

    const parentSummary = byName.get(family.name);
    const allStatuses = [
      ...(parentSummary ? [parentSummary.status] : []),
      ...childNodes.map((child) => child.status),
    ];
    let status = "passed";
    if (allStatuses.includes("error")) status = "error";
    else if (allStatuses.includes("failed")) status = "failed";
    else if (allStatuses.every((s) => s === "skipped")) status = "skipped";

    const durationMs =
      family.familyType === "relationship"
        ? childNodes.reduce((sum, child) => sum + child.durationMs, parentSummary?.durationMs ?? 0)
        : Math.max(parentSummary?.durationMs ?? 0, ...childNodes.map((child) => child.durationMs));
    const issueCount =
      (parentSummary?.issueIds.length ?? 0) +
      childNodes.reduce((sum, child) => sum + child.issueCount, 0);

    return {
      name: family.name,
      ...(family.doc !== undefined ? { doc: family.doc } : {}),
      ...(family.language !== undefined ? { language: family.language } : {}),
      description: family.description,
      familyType: family.familyType,
      status,
      durationMs,
      issueCount,
      children: childNodes,
    };
  });
}

function countUniqueTargetFiles(targets) {
  const seen = new Set();
  for (const files of Object.values(targets)) {
    for (const file of files) seen.add(file.path);
  }
  return seen.size;
}

function buildSourceIndex(targets) {
  const index = new Map();
  for (const files of Object.values(targets)) {
    for (const file of files) {
      if (file.status === "present" && file.text !== null && !index.has(file.path)) {
        index.set(file.path, file.text);
      }
    }
  }
  return Object.fromEntries(index);
}

export async function run(options = {}) {
  const startTime = performance.now();
  const debug = options.debug === true || process.env.CHEKR_DEBUG === "1";
  const cwd = resolve(options.cwd ?? process.cwd());
  const config = await loadConfig(cwd, options.configPath);
  const resolved = await resolveRunConfig(config, options);
  const controller = new AbortController();
  const abortFromExternal = () => controller.abort(options.signal?.reason);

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

    const totalFiles = countUniqueTargetFiles(targets);
    const workers = Math.min(resolved.concurrency, Math.max(1, resolved.executionUnits.length));

    options.onEvent?.({
      type: "run-start",
      families: resolved.familyTrees,
      totalTasks: resolved.checkers.length,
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
      onProgress: options.onProgress,
      onEvent: options.onEvent,
      version: await packageVersion(),
    });

    const issues = aggregateIssues(executed.issues);
    const groups = groupIssues(issues, resolved.grouping);
    const errors = aggregateErrors(executed.errors, { includeInternal: debug });
    const warnings = aggregateErrors([...resolved.warnings, ...executed.warnings], {
      includeInternal: debug,
    });
    const durationMs = Math.round(performance.now() - startTime);
    const tree = buildExecutionTree(resolved.familyTrees, executed.summaries);
    const summary = deriveSummary(
      executed.summaries,
      issues,
      errors,
      executed.suppressedIssues,
      executed.suppressedOccurrences,
      {
        warnings: warnings.length,
        totalFiles,
        workers: executed.workersUsed,
        durationMs,
      },
    );
    const cancelled = executed.cancelled || controller.signal.aborted;
    const passed = !cancelled && issues.length === 0 && errors.length === 0;

    options.onEvent?.({
      type: "run-end",
      status: cancelled ? "cancelled" : passed ? "passed" : "failed",
      summary,
      tree,
    });

    const result = {
      schemaVersion: 3,
      status: cancelled ? "cancelled" : passed ? "passed" : "failed",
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
