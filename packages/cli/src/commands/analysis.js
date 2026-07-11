import { writeFile } from "node:fs/promises";
import { AnalysisRecorder } from "../lib/core/analysis/recorder.js";
import { saveAnalysis } from "../lib/core/analysis/storage.js";
import {
  bold,
  dim,
  info,
  pass as passColor,
  fail as failColor,
  warn,
  fail,
  pass,
} from "../lib/utils/index.js";

/**
 * `chekr analysis` — print the recorded analysis history.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 */
export async function analysisCommand(flags, positionals, cwd) {
  const subcommand = positionals[0];

  if (subcommand === "prune") {
    await pruneAnalysisCommand(flags, positionals.slice(1), cwd);
    return;
  }

  if (subcommand === "export") {
    await exportAnalysisCommand(flags, positionals.slice(1), cwd);
    return;
  }

  const analysisFile = /** @type {string | undefined} */ (flags["analysis-file"]);
  const recorder = new AnalysisRecorder(cwd, analysisFile);
  const history = await recorder.getHistory();

  if (history.length === 0) {
    console.log(dim("No analysis history found."));
    return;
  }

  const selector = subcommand === "all" ? undefined : subcommand;
  const isLastRun = flags["last-run"] === true;

  if (isLastRun) {
    await showLastRunAnalysis(history, selector);
    return;
  }

  const filteredHistory = selector
    ? history.filter((r) => r.stepId === selector || r.name === selector)
    : history;

  if (filteredHistory.length === 0) {
    console.log(warn(`No analysis history found for selector "${selector}".`));
    return;
  }

  const limit = typeof flags.limit === "string" ? parseInt(flags.limit, 10) : 20;
  const lastRecords = filteredHistory.slice(-limit);

  console.log(
    bold(
      `\nAnalysis History ${selector ? `for "${selector}" ` : ""}(last ${lastRecords.length} records)\n`,
    ),
  );

  console.log(
    "  Timestamp                 Step                      Status  Files  Pass   Fail   Ignored  Violations  Duration",
  );
  console.log(
    "  ------------------------  ------------------------  ------  -----  -----  -----  -------  ----------  --------",
  );

  for (const record of lastRecords) {
    const timestamp = new Date(record.timestamp).toLocaleString();
    const name = record.name.length > 24 ? record.name.slice(0, 21) + "..." : record.name.padEnd(24);
    const status = record.status === "pass" ? passColor("PASS") : failColor("FAIL");
    const duration = `${record.duration}ms`.padStart(8);
    const total = String(record.filesChecked).padStart(5);
    const pass = String(record.passCount).padStart(5);
    const failCount = String(record.failCount).padStart(5);
    const ignored = String(record.ignoreCount || 0).padStart(7);
    const violations = String(record.totalViolations).padStart(10);

    console.log(
      `  ${timestamp.padEnd(24)}  ${name}  ${status}  ${total}  ${pass}  ${failCount}  ${ignored}  ${violations}  ${duration}`,
    );
  }

  // Summary
  const avgDuration = history.reduce((sum, r) => sum + r.duration, 0) / history.length;
  const totalPass = history.filter((r) => r.status === "pass").length;
  const totalFail = history.filter((r) => r.status === "fail").length;

  console.log(`\n${bold("Aggregate Stats")}`);
  console.log(`  Total runs:      ${history.length}`);
  console.log(
    `  Success rate:    ${((totalPass / history.length) * 100).toFixed(1)}% (${totalPass} pass, ${totalFail} fail)`,
  );
  console.log(`  Avg duration:    ${avgDuration.toFixed(1)}ms`);
  console.log("");
}

/**
 * Show full analysis for the last run.
 * @param {import('chekr').StepAnalysis[]} history
 * @param {string} [selector]
 */
async function showLastRunAnalysis(history, selector) {
  // A "run" might consist of multiple steps recorded with same/similar timestamp.
  // We'll take the latest timestamp and find all records within 1 second of it.
  const latestTimestamp = new Date(history[history.length - 1].timestamp).getTime();
  const lastRunRecords = history.filter(
    (r) => Math.abs(new Date(r.timestamp).getTime() - latestTimestamp) < 1000,
  );

  const filteredRecords = selector
    ? lastRunRecords.filter((r) => r.stepId === selector || r.name === selector)
    : lastRunRecords;

  if (filteredRecords.length === 0) {
    console.log(warn(`No records found for the last run${selector ? ` matching "${selector}"` : ""}.`));
    return;
  }

  console.log(bold(`\nFull Analysis for Last Run (${new Date(latestTimestamp).toLocaleString()})\n`));

  for (const record of filteredRecords) {
    printRecordDetails(record);
  }
}

/**
 * @param {import('chekr').StepAnalysis} record
 * @param {number} depth
 */
function printRecordDetails(record, depth = 0) {
  const indent = "  ".repeat(depth);
  const status = record.status === "pass" ? passColor("PASS") : failColor("FAIL");
  
  console.log(`${indent}${bold(record.name)} [${record.stepId}] — ${status}`);
  console.log(`${indent}  Metrics: ${record.filesChecked} files, ${record.passCount} pass, ${record.failCount} fail, ${record.ignoreCount} ignored, ${record.totalViolations} violations`);
  if (record.duration > 0) {
    console.log(`${indent}  Duration: ${record.duration}ms`);
  }

  if (record.config && Object.keys(record.config).length > 0) {
    console.log(`${indent}  Configuration:`);
    for (const [key, value] of Object.entries(record.config)) {
      if (key === "subCheckers") continue;
      console.log(`${indent}    ${dim(key)}: ${JSON.stringify(value)}`);
    }
  }

  if (record.children && record.children.length > 0) {
    console.log(`${indent}  Subcheckers:`);
    for (const child of record.children) {
      printRecordDetails(child, depth + 2);
    }
  }
  console.log("");
}

/**
 * `chekr analysis prune` — prune analysis history.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 */
async function pruneAnalysisCommand(flags, positionals, cwd) {
  const target = positionals[0];
  if (!target) {
    console.log(fail("Error: Missing target for analysis prune."));
    console.log("Usage: chekr analysis prune <step-id | \"all\">");
    process.exitCode = 1;
    return;
  }

  const analysisFile = /** @type {string | undefined} */ (flags["analysis-file"]);
  const recorder = new AnalysisRecorder(cwd, analysisFile);
  const history = await recorder.getHistory();

  if (history.length === 0) {
    console.log(warn("No analysis history to prune."));
    return;
  }

  let newHistory;
  if (target === "all") {
    newHistory = [];
  } else {
    newHistory = history.filter((r) => r.stepId !== target && r.name !== target);
  }

  if (newHistory.length === history.length) {
    console.log(warn(`No records found for target "${target}".`));
    return;
  }

  await saveAnalysis(recorder.filePath, newHistory);
  console.log(pass(`Pruned ${history.length - newHistory.length} records from analysis history.`));
}

/**
 * `chekr analysis export` — export analysis history to JSON.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 */
async function exportAnalysisCommand(flags, positionals, cwd) {
  const destination = positionals[0];
  if (!destination) {
    console.log(fail("Error: Missing destination for analysis export."));
    console.log("Usage: chekr analysis export <file-path>");
    process.exitCode = 1;
    return;
  }

  const analysisFile = /** @type {string | undefined} */ (flags["analysis-file"]);
  const recorder = new AnalysisRecorder(cwd, analysisFile);
  const history = await recorder.getHistory();

  try {
    await writeFile(destination, JSON.stringify(history, null, 2), "utf8");
    console.log(pass(`Exported ${history.length} records to ${destination}`));
  } catch (err) {
    console.log(fail(`Failed to export analysis: ${err.message}`));
    process.exitCode = 1;
  }
}
