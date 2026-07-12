import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const benchmarkDir = "scratch/benchmark-cgc";
const chekrPath = "../../packages/cli/src/index.js";

function run(cmd, env = {}) {
  return execSync(cmd, { cwd: benchmarkDir, stdio: "inherit", env: { ...process.env, ...env } });
}

console.log("\n🚀 Starting Performance Comparison: Pure No-Index vs CGC Alone\n");

// 1. Cleanup
if (existsSync(join(benchmarkDir, ".chekr-cache"))) {
  rmSync(join(benchmarkDir, ".chekr-cache"), { recursive: true });
}
if (existsSync(join(benchmarkDir, ".chekr-graph"))) {
  rmSync(join(benchmarkDir, ".chekr-graph"), { recursive: true });
}

// 2. Baseline: No Index, No Cache
console.log("\n⏱️  RUN 1: Baseline (No Index, No Cache)");
console.log("---------------------------------------");
const start1 = Date.now();
run(`node ${chekrPath} run --config chekr.config.js --no-cache --experimental.codeGraph.enabled=false`);
const end1 = Date.now();
const baselineDuration = end1 - start1;

// 3. Indexing
console.log("\n⚙️  Indexing the codebase...");
const startIdx = Date.now();
run(`node ${chekrPath} index`);
const endIdx = Date.now();
const indexDuration = endIdx - startIdx;

// 4. CGC Alone: With Index, No Cache
console.log("\n⏱️  RUN 2: CGC (With Index, No Cache)");
console.log("---------------------------------------");
const start2 = Date.now();
run(`node ${chekrPath} run --config chekr.config.js --no-cache`);
const end2 = Date.now();
const cgcDuration = end2 - start2;

console.log("\n📈 BENCHMARK SUMMARY");
console.log("====================");
console.log(`Baseline (No Index): ${baselineDuration}ms`);
console.log(`Indexing Time:       ${indexDuration}ms (One-time cost)`);
console.log(`CGC (With Index):    ${cgcDuration}ms`);
console.log(`Speedup:             ${(baselineDuration / cgcDuration).toFixed(2)}x`);
console.log("====================");
