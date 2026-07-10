import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { run } from "../packages/cli/src/lib/core/engine.js";
import { clearDirectoryCache } from "../packages/cli/src/lib/core/git/diff-cache.js";
import { clearScanCache } from "../packages/cli/src/lib/core/scanner.js";

const BENCH_DIR = join(process.cwd(), "scratch", "bench-project");

function setup(nRules, mFiles) {
  if (existsSync(BENCH_DIR)) {
    rmSync(BENCH_DIR, { recursive: true, force: true });
  }
  mkdirSync(BENCH_DIR, { recursive: true });

  // Init git
  execSync("git init", { cwd: BENCH_DIR, stdio: "ignore" });
  execSync('git config user.email "bench@example.com"', { cwd: BENCH_DIR, stdio: "ignore" });
  execSync('git config user.name "Bench"', { cwd: BENCH_DIR, stdio: "ignore" });

  // Create files
  const srcDir = join(BENCH_DIR, "src");
  mkdirSync(srcDir, { recursive: true });
  for (let i = 0; i < mFiles; i++) {
    writeFileSync(join(srcDir, `file-${i}.ts`), `export const a${i} = ${i};`);
  }

  // Create rules
  const rulesDir = join(BENCH_DIR, ".chekr", "checks");
  mkdirSync(rulesDir, { recursive: true });
  for (let i = 0; i < nRules; i++) {
    const ruleContent = `
export function check_rule_${i}(file, { report }) {
    // simple check
    if (file.source.includes('TODO')) {
       report({ message: 'No TODOs allowed' });
    }
}
`;
    writeFileSync(join(rulesDir, `check_rule_${i}.js`), ruleContent);
  }

  // Initial commit
  execSync("git add .", { cwd: BENCH_DIR, stdio: "ignore" });
  execSync('git commit -m "initial"', { cwd: BENCH_DIR, stdio: "ignore" });
}

async function runBench(nRules, mFiles, iterations) {
  console.log(`\nBenchmarking: ${nRules} rules, ${mFiles} files, ${iterations} iterations`);
  setup(nRules, mFiles);

  const results = [];

  // 1. Warm up (first run, no cache yet)
  console.log("Warm up (generating cache)...");
  await run({ cwd: BENCH_DIR, quiet: true, reporter: "json" });

  // 2. Performance runs
  for (let i = 0; i < iterations; i++) {
    // clearDirectoryCache(); // Let's keep the in-memory cache to see peak performance
    clearScanCache();
    const start = performance.now();
    await run({ cwd: BENCH_DIR, quiet: true, reporter: "json" });
    const end = performance.now();
    results.push(end - start);
    console.log(`  Iteration ${i + 1}: ${(end - start).toFixed(2)}ms`);
  }

  const avg = results.reduce((a, b) => a + b, 0) / results.length;
  const min = Math.min(...results);
  const max = Math.max(...results);
  results.sort((a, b) => a - b);
  const median = results[Math.floor(results.length / 2)];

  console.log(`Results:`);
  console.log(`  Avg:    ${avg.toFixed(2)}ms`);
  console.log(`  Median: ${median.toFixed(2)}ms`);
  console.log(`  Min:    ${min.toFixed(2)}ms`);
  console.log(`  Max:    ${max.toFixed(2)}ms`);

  return { nRules, mFiles, iterations, avg, median, min, max };
}

async function main() {
  const configs = [
    { n: 100, m: 1000, x: 5 },
  ];

  const summary = [];
  for (const config of configs) {
    const res = await runBench(config.n, config.m, config.x);
    summary.push(res);
  }

  console.log("\n" + "=".repeat(40));
  console.log("FINAL SUMMARY (PARALLEL)");
  console.log("=".repeat(40));
  console.table(summary);

  rmSync(BENCH_DIR, { recursive: true, force: true });
}

main().catch(console.error);
