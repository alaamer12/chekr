export function formatAgentJson(result) {
  return JSON.stringify({
    schemaVersion: result.schemaVersion,
    status: result.status,
    passed: result.passed,
    summary: result.summary,
    checkers: result.checkers,
    issues: result.issues,
    groups: result.groups,
    errors: result.errors,
    diagnostics: result.diagnostics,
  });
}
