export function formatAgentJson(result) {
  return JSON.stringify({
    schemaVersion: result.schemaVersion,
    status: result.status,
    passed: result.passed,
    summary: result.summary,
    ...(result.tree !== undefined ? { tree: result.tree } : {}),
    checkers: result.checkers,
    issues: result.issues,
    groups: result.groups,
    errors: result.errors,
    warnings: result.warnings ?? [],
    diagnostics: result.diagnostics,
  });
}
