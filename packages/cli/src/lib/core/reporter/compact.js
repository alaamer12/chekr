import { fail, pass } from "../../utils/index.js";

/**
 * @param {object} result
 */
export function reportCompact(result, output = consoleOutput()) {
  for (const step of result.steps) {
    const icon = step.status === "fail" ? fail("F") : pass("P");
    const count = step.violations.length > 0 ? ` (${step.violations.length})` : "";
    output.write(`${icon} ${step.step}. ${step.name}${count}`);
    for (const child of step.children ?? []) {
      const childIcon = child.status === "fail" ? fail("F") : pass("P");
      output.write(`  ${childIcon} ↳ ${child.id}${child.violations.length ? ` (${child.violations.length})` : ""}`);
    }
  }

  const totalViolations = result.violations?.length ?? 0;
  const safeCount = result.suppressedFindings?.length ?? 0;
  const status = result.passed ? pass("PASS") : fail("FAIL");
  const safe = safeCount > 0 ? `, ${safeCount} safe` : "";
  output.write(`${status} — ${totalViolations} violations${safe}`);
  for (const file of result.ignoredFiles ?? []) output.write(`I ${file}`);
}

function consoleOutput() { return { write: (value) => process.stdout.write(`${value}\n`) }; }
