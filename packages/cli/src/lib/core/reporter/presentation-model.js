export function createStepPresentation(step, name, violations, cacheInfo = {}, children = []) {
  const status = violations.length > 0 ? "fail" : "pass";
  const processedViolations = violations.map((v) => ({
    file: v.file ?? "(unknown file)",
    line: v.line,
    message: v.message ?? "Violation",
    text: v.text,
    fix: v.fix,
    severity: v.severity ?? "error",
    ...v,
  }));

  return {
    step,
    name,
    status,
    violations: processedViolations,
    cacheInfo,
    children: children.map((c) => ({
      ...c,
      status: c.violations?.length > 0 ? "fail" : "pass",
    })),
  };
}

export function createSummaryPresentation(stepResults, meta = {}) {
  const totalViolations = stepResults.reduce((total, step) => total + step.violations.length, 0);
  const failed = stepResults.filter((step) => step.status === "fail").length;
  const passed = stepResults.filter((step) => step.status === "pass").length;

  return {
    failed,
    passed,
    total: stepResults.length,
    violations: totalViolations,
    timestamp: meta.timestamp ?? new Date().toISOString(),
    duration: meta.duration,
  };
}
