import { writeFile } from "node:fs/promises";
import path from "node:path";
import { AnalysisManager } from "../lib/analysis-manager.js";
import { AnalysisRecorder } from "../lib/core/analysis/recorder.js";
import {
  bold,
  dim,
  fail,
  fail as failColor,
  pass,
  pass as passColor,
  warn,
} from "../lib/utils/index.js";

/**
 * `chekr analysis` — print the recorded analysis history.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {{ logger?: import("../cli/logger.js").Logger }} [context]
 */
export async function analysisCommand(flags, positionals, cwd, context = {}) {
  const logger = context.logger;
  const subcommand = positionals[0];

  if (subcommand === "prune") {
    const result = await pruneAnalysisCommand(flags, positionals.slice(1), cwd, logger);
    return typeof result === "object" ? result : { passed: true };
  }

  if (subcommand === "export") {
    const result = await exportAnalysisCommand(flags, positionals.slice(1), cwd, logger);
    return typeof result === "object" ? result : { passed: true };
  }

  const analysisFile = /** @type {string | undefined} */ (flags["analysis-file"]);
  const recorder = new AnalysisRecorder(cwd, analysisFile);
  const history = await recorder.getHistory();

  if (history.length === 0) {
    logger?.info(dim("No analysis history found."));
    return { passed: true };
  }

  const selector = subcommand === "all" ? undefined : subcommand;
  const isLastRun = flags["last-run"] === true;

  if (isLastRun) {
    await showLastRunAnalysis(history, selector, logger);
    return { passed: true };
  }

  const filteredHistory = selector
    ? history.filter((r) => r.stepId === selector || r.name === selector)
    : history;

  if (filteredHistory.length === 0) {
    logger?.info(warn(`No analysis history found for selector "${selector}".`));
    return { passed: true };
  }

  const limit = typeof flags.limit === "string" ? parseInt(flags.limit, 10) : 20;
  const lastRecords = filteredHistory.slice(-limit);

  logger?.info(
    bold(
      `\nAnalysis History ${selector ? `for "${selector}" ` : ""}(last ${lastRecords.length} records)\n`,
    ),
  );

  logger?.info(
    "  Timestamp                 Step                      Status  Files  Pass   Fail   Ignored  Violations  Duration",
  );
  logger?.info(
    "  ------------------------  ------------------------  ------  -----  -----  -----  -------  ----------  --------",
  );

  for (const record of lastRecords) {
    const timestamp = new Date(record.timestamp).toLocaleString();
    const name =
      record.name.length > 24 ? `${record.name.slice(0, 21)}...` : record.name.padEnd(24);
    const status = record.status === "pass" ? passColor("PASS") : failColor("FAIL");
    const duration = `${record.duration}ms`.padStart(8);
    const total = String(record.filesChecked).padStart(5);
    const pass = String(record.passCount).padStart(5);
    const failCount = String(record.failCount).padStart(5);
    const ignored = String(record.ignoreCount || 0).padStart(7);
    const violations = String(record.totalViolations).padStart(10);

    logger?.info(
      `  ${timestamp.padEnd(24)}  ${name}  ${status}  ${total}  ${pass}  ${failCount}  ${ignored}  ${violations}  ${duration}`,
    );
  }

  // Summary
  const avgDuration = history.reduce((sum, r) => sum + r.duration, 0) / history.length;
  const totalPass = history.filter((r) => r.status === "pass").length;
  const totalFail = history.filter((r) => r.status === "fail").length;

  logger?.info(`\n${bold("Aggregate Stats")}`);
  logger?.info(`  Total runs:      ${history.length}`);
  logger?.info(
    `  Success rate:    ${((totalPass / history.length) * 100).toFixed(1)}% (${totalPass} pass, ${totalFail} fail)`,
  );
  logger?.info(`  Avg duration:    ${avgDuration.toFixed(1)}ms`);
  logger?.info("");

  return { passed: true };
}

/**
 * Show full analysis for the last run.
 * @param {import('chekr').StepAnalysis[]} history
 * @param {string} [selector]
 */
async function showLastRunAnalysis(history, selector, logger) {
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
    logger?.info(
      warn(`No records found for the last run${selector ? ` matching "${selector}"` : ""}.`),
    );
    return;
  }

  logger?.info(
    bold(`\nFull Analysis for Last Run (${new Date(latestTimestamp).toLocaleString()})\n`),
  );

  for (const record of filteredRecords) {
    printRecordDetails(record, 0, logger);
  }
}

/**
 * @param {import('chekr').StepAnalysis} record
 * @param {number} depth
 */
function printRecordDetails(record, depth = 0, logger) {
  const indent = "  ".repeat(depth);
  const status = record.status === "pass" ? passColor("PASS") : failColor("FAIL");

  logger?.info(`${indent}${bold(record.name)} [${record.stepId}] — ${status}`);
  logger?.info(
    `${indent}  Metrics: ${record.filesChecked} files, ${record.passCount} pass, ${record.failCount} fail, ${record.ignoreCount} ignored, ${record.totalViolations} violations`,
  );
  if (record.duration > 0) {
    logger?.info(`${indent}  Duration: ${record.duration}ms`);
  }

  if (record.config && Object.keys(record.config).length > 0) {
    logger?.info(`${indent}  Configuration:`);
    for (const [key, value] of Object.entries(record.config)) {
      if (key === "subCheckers") continue;
      logger?.info(`${indent}    ${dim(key)}: ${JSON.stringify(value)}`);
    }
  }

  if (record.children && record.children.length > 0) {
    logger?.info(`${indent}  Subcheckers:`);
    for (const child of record.children) {
      printRecordDetails(child, depth + 2, logger);
    }
  }
  logger?.info("");
}

/**
 * `chekr analysis prune` — prune analysis history.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {import("../cli/logger.js").Logger} [logger]
 */
async function pruneAnalysisCommand(flags, positionals, cwd, logger) {
  const target = positionals[0];
  if (!target) {
    logger?.error(fail("Error: Missing target for analysis prune."));
    logger?.error('Usage: chekr analysis prune <step-id | "all">');
    return { passed: false };
  }

  const analysisFile = /** @type {string | undefined} */ (flags["analysis-file"]);
  const analysisPath = path.isAbsolute(analysisFile || ".chekr-analysis")
    ? analysisFile || ".chekr-analysis"
    : path.join(cwd, analysisFile || ".chekr-analysis");

  const manager = new AnalysisManager(analysisPath);
  const prunedCount = await manager.prune({
    stepId: target === "all" ? undefined : target,
    all: target === "all",
  });

  if (prunedCount === 0) {
    logger?.info(warn(`No records found for target "${target}".`));
  } else {
    logger?.info(pass(`Pruned ${prunedCount} records from analysis history.`));
  }
}

/**
 * `chekr analysis export` — export analysis history to JSON.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {import("../cli/logger.js").Logger} [logger]
 */
async function exportAnalysisCommand(flags, positionals, cwd, logger) {
  const destination = positionals[0];
  if (!destination) {
    logger?.error(fail("Error: Missing destination for analysis export."));
    logger?.error("Usage: chekr analysis export <file-path>");
    return { passed: false };
  }

  const analysisFile = /** @type {string | undefined} */ (flags["analysis-file"]);
  const recorder = new AnalysisRecorder(cwd, analysisFile);
  const history = await recorder.getHistory();

  try {
    await writeFile(destination, JSON.stringify(history, null, 2), "utf8");
    logger?.info(pass(`Exported ${history.length} records to ${destination}`));
  } catch (err) {
    logger?.error(fail(`Failed to export analysis: ${err.message}`));
    return { passed: false };
  }
}
