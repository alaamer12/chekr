import { bold, dim, fail, file as fileColor, lineNum, pass } from "../../utils/index.js";
import { createStepPresentation } from "./presentation-model.js";
import { renderStepLabel, separator } from "./terminal-layout.js";

const DISPLAY_SKIP = new Set(["_files"]);

/**
 * @param {number} step
 * @param {string} name
 * @param {Array<Record<string, unknown>>} violations
 * @param {{ fullyCached?: boolean, skipped?: number, checked?: number, optimize?: boolean, meshSkippedPairs?: number }} [cacheInfo]
 * @param {Array<{ id: string, status: string, violations: unknown[] }>} [children]
 */
export function printStepResult(
  step,
  name,
  violations,
  cacheInfo = {},
  children = [],
  output = consoleOutput(),
) {
  const presentation = createStepPresentation(step, name, violations, cacheInfo, children);

  let cacheSuffix = "";
  if (!cacheInfo.fullyCached && (cacheInfo.skipped ?? 0) > 0) {
    const infoText = cacheInfo.optimize
      ? `mesh: ${cacheInfo.skipped} clean files${(cacheInfo.meshSkippedPairs ?? 0) > 0 ? ` · ${cacheInfo.meshSkippedPairs.toLocaleString()} pairs skipped` : ""}`
      : `cache skipped ${cacheInfo.skipped} clean files`;
    cacheSuffix = dim(` (${infoText})`);
  }

  let statusText;
  if (presentation.status === "fail") {
    statusText = fail(`❌ FAIL  (${presentation.violations.length} violations)`) + cacheSuffix;
  } else if (cacheInfo.fullyCached) {
    statusText = pass(`⚡ CACHED (${cacheInfo.skipped ?? 0} files, same commit)`);
  } else if (cacheInfo.filesInScope === 0) {
    statusText = pass(`✅ PASS`) + dim(` (0 files in scope)`);
  } else if (cacheInfo.checked === 0 && (cacheInfo.skipped ?? 0) > 0) {
    statusText = pass(`✅ PASS (cache: ${cacheInfo.skipped} skipped)`);
  } else {
    statusText = pass("✅ PASS") + cacheSuffix;
  }

  output.write(`${renderStepLabel(presentation.step, presentation.name)} ${statusText}`);

  for (const child of presentation.children) {
    const childStatus = child.status === "fail" ? fail("❌ FAIL") : pass("✅ PASS");
    const violationCount = child.violations?.length
      ? ` (${child.violations.length} violations)`
      : "";
    output.write(`   ↳ ${column(child.id, 44)} ${childStatus}${violationCount}`);
  }
}

/**
 * @param {Array<Record<string, unknown>>} violations
 */
export function printViolations(violations, output = consoleOutput()) {
  output.write("");

  for (const v of violations) {
    const file = /** @type {string} */ (v.file ?? "(unknown file)");
    const line = /** @type {number | undefined} */ (v.line);
    const message = /** @type {string} */ (v.message ?? "Violation");

    output.write(`  ${fileColor(file)} ${lineNum(line)}`);
    output.write(`    ${fail("❌")} ${message}`);

    if (v.text) {
      output.write(`       ${dim(String(v.text))}`);
    }
    if (v.fix) {
      output.write(`       ${dim(`Fix: ${v.fix}`)}`);
    }

    if (Array.isArray(v.occurrences)) {
      for (const occ of v.occurrences) {
        if (!occ || typeof occ !== "object") continue;
        const occFile = /** @type {string} */ (occ.file ?? "(unknown file)");
        const occLine = /** @type {number | undefined} */ (occ.line);
        output.write(`       ${dim(`· involved: ${fileColor(occFile)} ${lineNum(occLine)}`)}`);
        if (occ.text) {
          output.write(`         ${dim(String(occ.text))}`);
        }
      }
    }

    for (const [key, value] of Object.entries(v)) {
      if (DISPLAY_SKIP.has(key)) continue;
      if (
        [
          "file",
          "line",
          "message",
          "text",
          "fix",
          "severity",
          "occurrences",
          "step",
          "checkId",
        ].includes(key)
      )
        continue;
      if (value === undefined || value === null || value === "") continue;

      const rendered = typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
      output.write(`       ${dim(`${key}: ${rendered}`)}`);
    }

    output.write("");
  }
}

/**
 * Audit footer when all steps run (--no-bail / --pass).
 * @param {Array<{ step: number, name: string, status: string, violations: unknown[] }>} stepResults
 */
export function printPassSummary(stepResults, output = consoleOutput()) {
  output.write("");
  output.write(separator());

  const failedCount = stepResults.filter((s) => s.status === "fail").length;
  const passedCount = stepResults.filter((s) => s.status === "pass").length;
  const totalViolations = stepResults.reduce((sum, s) => sum + s.violations.length, 0);

  const failText = fail(`❌ ${failedCount} steps failed`);
  const passText = pass(`✅ ${passedCount} steps passed`);
  output.write(`  ${failText}  |  ${passText}  |  ${totalViolations} total violations`);
  output.write(separator());
  output.write("");

  for (const step of stepResults) {
    if (step.status === "fail" && step.violations.length > 0) {
      output.write(bold(`Step ${step.step} violations:`));
      printViolations(/** @type {Array<Record<string, unknown>>} */ (step.violations), output);
    }
  }
}

/**
 * @param {object} result
 */
export function reportDefault(result, output = consoleOutput()) {
  const bail = result.meta?.bail !== false;

  if (result.suppressedFindings?.length) {
    output.write(dim(`\nSafe: ${result.suppressedFindings.length} suppressed findings`));
    printViolations(result.suppressedFindings, output);
  }
  if (result.diagnostics?.length) {
    for (const diagnostic of result.diagnostics) {
      output.write(dim(`Diagnostic ${diagnostic.code}: ${diagnostic.message}`));
    }
  }

  if (!bail) {
    printPassSummary(result.steps, output);
  }
}

function consoleOutput() {
  return { write: (value) => process.stdout.write(`${value}\n`) };
}
