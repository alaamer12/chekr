import { resolve } from "node:path";
import { aggregateIssues, deriveSummary, groupIssues } from "../model/index.js";
import { loadConfig, resolveRunConfig } from "./config/index.js";
import { executeCheckers } from "./execute.js";
import { packageVersion } from "./package-version.js";
import { resolveTargets } from "./targets/resolve-targets.js";

export async function run(options = {}) {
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
      onProgress: (update) => options.onProgress?.("target", update),
    });
    const executed = await executeCheckers({
      checkers: resolved.checkers,
      targets,
      cwd,
      failFast: resolved.failFast,
      signal: controller.signal,
      onProgress: options.onProgress,
      version: await packageVersion(),
    });
    const issues = aggregateIssues(executed.issues);
    const groups = groupIssues(issues, resolved.grouping);
    const summary = deriveSummary(
      executed.summaries,
      issues,
      executed.errors,
      executed.suppressedIssues,
      executed.suppressedOccurrences,
    );
    const cancelled = executed.cancelled || controller.signal.aborted;
    const passed = !cancelled && issues.length === 0 && executed.errors.length === 0;

    return {
      schemaVersion: 1,
      status: cancelled ? "cancelled" : passed ? "passed" : "failed",
      passed,
      summary,
      checkers: executed.summaries,
      issues,
      groups,
      errors: executed.errors,
      diagnostics: executed.diagnostics,
    };
  } finally {
    options.signal?.removeEventListener("abort", abortFromExternal);
  }
}
