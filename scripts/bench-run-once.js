#!/usr/bin/env node
/**
 * One timed benchmark run, in its own process.
 *
 * Prints a single JSON line on stdout so the parent harness can separate the
 * time spent *inside* the check phase from the Node startup + module-loading
 * overhead of the process itself. The original benchmark conflated the two,
 * which is how a cold first run turned into a fake 7.19x speedup.
 *
 * @module scripts/bench-run-once
 */

import { createHash } from "node:crypto";
import { run } from "../packages/cli/src/lib/core/engine.js";

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {Record<string, string>} */
  const args = {};
  for (const raw of argv) {
    const [key, value = "true"] = raw.replace(/^--/, "").split("=");
    args[key] = value;
  }
  return args;
}

/**
 * sha256 over sorted logicalIds. Must be identical across every mode — an
 * optimization that changes results is a bug, not a speedup.
 * @param {Array<Record<string, unknown>>} violations
 * @returns {string}
 */
function violationDigest(violations) {
  const ids = violations
    .map((v) => String(v.logicalId ?? `${v.file}:${v.line}:${v.message}`))
    .sort();
  return createHash("sha256").update(ids.join("\n")).digest("hex");
}

const args = parseArgs(process.argv.slice(2));
const processStart = Date.now();

// Repo-level checks resolve `scanPath` against process.cwd(), so this process
// must sit in the fixture exactly as the real CLI would.
process.chdir(args.dir);

/** @type {Record<string, unknown>} */
const config = {
  cwd: process.cwd(),
  configPath: args.config,
  quiet: true,
  logger: { info() {}, warn() {}, error() {}, debug() {} },
};

// Optional cross-validation of the CLI flag path against the config-file path.
if (args.cgc === "true" || args.cgc === "false") {
  config.experimental = { codeGraph: { enabled: args.cgc === "true" } };
}

// The reporter writes to stdout; this process reserves stdout for its JSON line.
const realWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = () => true;

let result;
let checkMs;
try {
  const checkStart = performance.now();
  result = await run(config);
  checkMs = performance.now() - checkStart;
} finally {
  process.stdout.write = realWrite;
}

const step = result.steps[0];
const pairStats = step?.cacheInfo?.pairStats ?? {};

realWrite(
  `${JSON.stringify({
    checkMs: Number(checkMs.toFixed(2)),
    processMs: Date.now() - processStart,
    violationCount: result.violations.length,
    violationDigest: violationDigest(result.violations),
    candidatePairs: pairStats.candidatePairs ?? 0,
    graphPrunedPairs: pairStats.graphPrunedPairs ?? 0,
    comparisonsRun: pairStats.comparisonsRun ?? 0,
    graphPruningActive: pairStats.graphPruningActive === true,
    meshSkippedPairs: step?.cacheInfo?.meshSkippedPairs ?? 0,
    filesInScope: step?.cacheInfo?.filesInScope ?? 0,
  })}\n`,
);
