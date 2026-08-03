#!/usr/bin/env node
/**
 * Multi-mode benchmark for Code Graph Context (CGC) and the Mesh optimizer.
 *
 * Replaces `scratch/deep_compare_benchmark.js`, which had one un-warmed
 * iteration per mode, timed whole `node` processes, ran modes in an order that
 * mapped monotonically onto cache warmth, and toggled CGC with a flag the CLI
 * silently ignored. Every one of those biases pointed the same direction.
 *
 * Guarantees here:
 *   - warmups are discarded, and mode order is reshuffled every iteration, so
 *     OS/page-cache warmth cannot alias onto mode identity;
 *   - check time is measured in-process and reported separately from process
 *     time, so Node startup is never counted as check cost;
 *   - indexing cost is reported as its own line item, never amortized;
 *   - every run reports pair-space counters, so a speedup claim is backed by
 *     comparisons actually skipped;
 *   - modes are grouped by whether they may drop findings. Every *lossless* mode
 *     must produce an identical violation digest, and every *pruning* mode must
 *     agree with the other pruning modes; the suite exits non-zero otherwise.
 *     Graph pruning legitimately reduces recall (reachability is not a proxy for
 *     similarity), so the recall delta is reported as a number rather than
 *     hidden behind a single all-modes digest assertion.
 *
 * Usage:
 *   bun scripts/bench-cgc.js --files=80 --iterations=5 --warmups=2 --modes=all
 *
 * @module scripts/bench-cgc
 */

import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_VARIANTS, generateFixture } from "./bench-fixture.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(REPO_ROOT, "packages", "cli", "src", "index.js");
const RUN_ONCE = join(REPO_ROOT, "scripts", "bench-run-once.js");

/**
 * @typedef {object} BenchMode
 * @property {string} id
 * @property {string} config config file inside the fixture
 * @property {boolean} coldCache wipe the result cache before each timed run
 * @property {boolean} touchFile modify one file before each timed run
 * @property {boolean} prunes whether graph pruning may drop findings in this mode
 * @property {string} isolates what the mode is meant to measure
 */

/** @type {BenchMode[]} */
const MODES = [
  {
    id: "baseline",
    config: "chekr.config.js",
    coldCache: false,
    touchFile: false,
    prunes: false,
    isolates: "true quadratic cost — no CGC, no Mesh",
  },
  {
    id: "cgc",
    config: "chekr.cgc.config.js",
    coldCache: false,
    touchFile: false,
    prunes: true,
    isolates: "graph pruning alone",
  },
  {
    id: "mesh",
    config: "chekr.mesh.config.js",
    coldCache: false,
    touchFile: false,
    prunes: false,
    isolates: "Mesh alone, warm cache",
  },
  {
    id: "cgc+mesh",
    config: "chekr.cgc-mesh.config.js",
    coldCache: false,
    touchFile: false,
    prunes: true,
    isolates: "both, warm cache",
  },
  {
    id: "incremental",
    config: "chekr.cgc-mesh.config.js",
    coldCache: false,
    touchFile: true,
    prunes: true,
    isolates: "single-file-change path",
  },
  {
    id: "mesh-cold",
    config: "chekr.mesh-cold.config.js",
    coldCache: true,
    touchFile: false,
    prunes: false,
    isolates: "Mesh's first-run cache-build tax",
  },
];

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
 * @param {number[]} values
 * @returns {{ min: number, median: number, mean: number, stddev: number }}
 */
export function summarize(values) {
  if (values.length === 0) return { min: 0, median: 0, mean: 0, stddev: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : /** @type {number} */ (
        sorted[mid]
      );
  const mean = sorted.reduce((sum, v) => sum + v, 0) / sorted.length;
  const variance = sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / sorted.length;
  return {
    min: round(sorted[0]),
    median: round(median),
    mean: round(mean),
    stddev: round(Math.sqrt(variance)),
  };
}

/** @param {number} n */
function round(n) {
  return Number(n.toFixed(1));
}

/**
 * Deterministic shuffle so a run is reproducible from its seed.
 * @template T
 * @param {T[]} items
 * @param {() => number} random
 * @returns {T[]}
 */
function shuffle(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * @param {string} dir
 * @param {BenchMode} mode
 * @returns {Record<string, number | string | boolean>}
 */
function runOnce(dir, mode) {
  if (mode.coldCache) {
    const cacheDir = CONFIG_VARIANTS[mode.config]?.cacheDir;
    if (!cacheDir) throw new Error(`No cacheDir known for ${mode.config}`);
    rmSync(join(dir, cacheDir), { recursive: true, force: true });
  }

  // A touched file is restored afterwards, so the fixture — and therefore the
  // violation digest every mode is compared against — stays byte-identical.
  const touched = mode.touchFile ? join(dir, "capabilities", "cap0", "View3.jsx") : null;
  const original = touched ? readFileSync(touched, "utf8") : null;
  if (touched) writeFileSync(touched, `${original}\n// touched ${Date.now()}\n`);

  try {
    const stdout = execFileSync(
      process.execPath,
      [RUN_ONCE, `--dir=${dir}`, `--config=${mode.config}`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}");
  } finally {
    if (touched && original !== null) writeFileSync(touched, original);
  }
}

/**
 * @param {string} dir
 * @returns {number} indexing duration in ms
 */
function buildIndex(dir) {
  rmSync(join(dir, ".chekr-graph"), { recursive: true, force: true });
  const start = Date.now();
  execFileSync(process.execPath, [CLI, "index"], {
    cwd: dir,
    stdio: "ignore",
  });
  return Date.now() - start;
}

/** @param {number} seed */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const files = Number(args.files ?? 80);
  const iterations = Number(args.iterations ?? 5);
  const warmups = Number(args.warmups ?? 2);
  const seed = Number(args.seed ?? 20260803);
  const dir = resolve(args.dir ?? join(REPO_ROOT, "scratch", "bench-fixture"));
  const selected =
    !args.modes || args.modes === "all" ? MODES : MODES.filter((m) => args.modes.split(",").includes(m.id));

  if (selected.length === 0) throw new Error(`No modes matched --modes=${args.modes}`);

  const fixture = generateFixture({ dir, files, seed });
  console.log(
    `Fixture: ${fixture.files} files, ${fixture.clusters} clusters, ` +
      `${fixture.duplicatePairs} true duplicate pairs → ${dir}`,
  );

  const indexMs = buildIndex(dir);
  console.log(`Indexing: ${indexMs}ms (one-time, reported separately — never amortized)`);

  /** @type {Map<string, Record<string, any>[]>} */
  const samples = new Map(selected.map((m) => [m.id, []]));
  const random = createRandom(seed);

  // Every mode owns its cache, so each warm-cache mode must build its own.
  for (const mode of selected) runOnce(dir, mode);

  for (let w = 0; w < warmups; w++) {
    for (const mode of shuffle(selected, random)) runOnce(dir, mode);
  }
  console.log(`Discarded ${warmups} warmup iteration(s) per mode.`);

  for (let i = 0; i < iterations; i++) {
    for (const mode of shuffle(selected, random)) {
      samples.get(mode.id)?.push(runOnce(dir, mode));
    }
    console.log(`  iteration ${i + 1}/${iterations} done`);
  }

  /** @type {Record<string, any>[]} */
  const rows = [];
  for (const mode of selected) {
    const runs = samples.get(mode.id) ?? [];
    const last = runs.at(-1) ?? {};
    rows.push({
      mode: mode.id,
      prunes: mode.prunes,
      isolates: mode.isolates,
      checkMs: summarize(runs.map((r) => r.checkMs)),
      processMs: summarize(runs.map((r) => r.processMs)),
      candidatePairs: last.candidatePairs ?? 0,
      graphPrunedPairs: last.graphPrunedPairs ?? 0,
      meshSkippedPairs: last.meshSkippedPairs ?? 0,
      comparisonsRun: last.comparisonsRun ?? 0,
      graphPruningActive: last.graphPruningActive === true,
      violationCount: last.violationCount ?? 0,
      violationDigest: last.violationDigest ?? "",
    });
  }

  const baseline = rows.find((r) => r.mode === "baseline");
  for (const row of rows) {
    row.speedup = baseline ? round(baseline.checkMs.median / row.checkMs.median) : null;
  }

  console.log("\nmode          checkMs(median)  speedup  comparisons  graphPruned  meshSkipped  violations");
  for (const row of rows) {
    console.log(
      `${row.mode.padEnd(13)} ${String(row.checkMs.median).padStart(14)}  ` +
        `${String(row.speedup ?? "-").padStart(7)}  ${String(row.comparisonsRun).padStart(11)}  ` +
        `${String(row.graphPrunedPairs).padStart(11)}  ${String(row.meshSkippedPairs).padStart(11)}  ` +
        `${String(row.violationCount).padStart(10)}`,
    );
  }

  // Correctness gate. Runs last so the numbers are visible even on failure.
  // Consistency is required *within* each group; a difference between the groups
  // is the measured recall cost of pruning, reported rather than asserted away.
  const groups = [
    { label: "lossless", rows: rows.filter((r) => !r.prunes) },
    { label: "pruning", rows: rows.filter((r) => r.prunes) },
  ].filter((g) => g.rows.length > 0);

  let ok = true;
  for (const group of groups) {
    const digests = new Map(group.rows.map((r) => [r.violationDigest, r.mode]));
    if (digests.size === 1) {
      console.log(
        `\n✓ ${group.label} modes agree (${group.rows.map((r) => r.mode).join(", ")}): ` +
          `${group.rows[0].violationCount} violations, digest ${[...digests.keys()][0].slice(0, 16)}…`,
      );
    } else {
      ok = false;
      console.log(`\n✗ ${group.label} modes DISAGREE: ${JSON.stringify([...digests])}`);
    }
  }

  const lossless = groups.find((g) => g.label === "lossless")?.rows[0];
  const pruning = groups.find((g) => g.label === "pruning")?.rows[0];
  const recall =
    lossless && pruning && lossless.violationCount > 0
      ? {
          losslessViolations: lossless.violationCount,
          pruningViolations: pruning.violationCount,
          missed: lossless.violationCount - pruning.violationCount,
          recallPct: round((pruning.violationCount / lossless.violationCount) * 100),
        }
      : null;

  if (recall) {
    console.log(
      `\nRecall cost of graph pruning: ${recall.pruningViolations}/${recall.losslessViolations} ` +
        `findings kept (${recall.recallPct}%), ${recall.missed} missed. ` +
        "Reachability is not a proxy for similarity — this is why CGC stays opt-in.",
    );
  }

  const report = {
    generatedAt: new Date().toISOString(),
    machine: { platform: process.platform, arch: process.arch, node: process.version },
    fixture: { ...fixture, seed },
    protocol: { iterations, warmups, modeOrder: "reshuffled every iteration" },
    indexMs,
    digestsMatch: ok,
    recall,
    modes: rows,
  };

  if (args.json) {
    writeFileSync(resolve(REPO_ROOT, args.json), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`JSON written to ${args.json}`);
  }

  if (args["keep-fixture"] !== "true") {
    rmSync(dir, { recursive: true, force: true });
  }

  if (!ok) process.exitCode = 1;
}

await main();
