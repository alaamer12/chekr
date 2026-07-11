import { fail, pass } from "../../utils/index.js";
import { createStepPresentation } from "./presentation-model.js";
import { column } from "./terminal-layout.js";

/**
 * @param {object} result
 */
export function reportCompact(result, output = consoleOutput()) {
  for (const step of result.steps) {
    const presentation = createStepPresentation(
      step.step,
      step.name,
      step.violations,
      step.cacheInfo,
      step.children,
    );
    const icon = presentation.status === "fail" ? fail("F") : pass("P");
    const count = presentation.violations.length > 0 ? ` (${presentation.violations.length})` : "";

    output.write(`${icon} ${presentation.step}. ${column(presentation.name, 40)}${count}`);

    for (const child of presentation.children) {
      const childIcon = child.status === "fail" ? fail("F") : pass("P");
      output.write(
        `  ${childIcon} ↳ ${column(child.id, 38)}${child.violations.length ? ` (${child.violations.length})` : ""}`,
      );
    }
  }

  const totalViolations = result.violations?.length ?? 0;
  const safeCount = result.suppressedFindings?.length ?? 0;
  const passed = result.passed ?? result.steps.every((s) => s.status === "pass");
  const status = passed ? pass("PASS") : fail("FAIL");
  const safe = safeCount > 0 ? `, ${safeCount} safe` : "";
  output.write(`\n${status} — ${totalViolations} violations${safe}`);
  for (const file of result.ignoredFiles ?? []) output.write(`I ${file}`);
}

function consoleOutput() {
  return { write: (value) => process.stdout.write(`${value}\n`) };
}
