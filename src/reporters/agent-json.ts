import type { RunResult } from "../types/index.ts";

export function formatAgentJson(result: RunResult): string {
  return JSON.stringify({
    schemaVersion: result.schemaVersion,
    status: result.status,
    passed: result.passed,
    summary: result.summary,
    tree: result.tree,
    checkers: result.checkers,
    issues: result.issues,
    groups: result.groups,
    errors: result.errors,
    warnings: result.warnings,
    diagnostics: result.diagnostics,
  });
}
