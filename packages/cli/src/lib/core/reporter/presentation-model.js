export function createStepPresentation(step, name, violations, cacheInfo = {}, children = []) {
  const status = violations.length > 0 ? "fail" : "pass";
  return { step, name, status, violations, cacheInfo, children };
}

export function createSummaryPresentation(stepResults) {
  return {
    failed: stepResults.filter((step) => step.status === "fail").length,
    passed: stepResults.filter((step) => step.status === "pass").length,
    violations: stepResults.reduce((total, step) => total + step.violations.length, 0),
  };
}