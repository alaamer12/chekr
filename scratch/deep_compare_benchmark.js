import { execSync } from "node:child_process";
import { existsSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const benchmarkDir = "scratch/benchmark-cgc";
const chekrPath = "../../packages/cli/src/index.js";

function run(cmd, env = {}) {
  return execSync(cmd, { cwd: benchmarkDir, stdio: "inherit", env: { ...process.env, ...env } });
}

console.log("\n🚀 Starting Deep Performance Comparison\n");

// 1. Cleanup
console.log("🧹 Cleaning up environment...");
if (existsSync(join(benchmarkDir, ".chekr-cache"))) {
  rmSync(join(benchmarkDir, ".chekr-cache"), { recursive: true });
}
if (existsSync(join(benchmarkDir, ".chekr-graph"))) {
  rmSync(join(benchmarkDir, ".chekr-graph"), { recursive: true });
}

// Ensure the benchmark dir has a package.json for module support
if (!existsSync(join(benchmarkDir, "package.json"))) {
  writeFileSync(join(benchmarkDir, "package.json"), JSON.stringify({ type: "module" }, null, 2));
}

// 2. RUN 1: Raw (No Index, No Mesh)
console.log("\n⏱️  RUN 1: Raw (No Index, No Mesh)");
console.log("---------------------------------------");
const start1 = Date.now();
// --no-cache disables Mesh, --experimental.codeGraph.enabled=false disables CGC pruning
run(`node ${chekrPath} run --config chekr.config.js --no-cache --experimental.codeGraph.enabled=false`);
const end1 = Date.now();
const rawDuration = end1 - start1;

// 3. Indexing
console.log("\n⚙️  Indexing the codebase...");
const startIdx = Date.now();
run(`node ${chekrPath} index`);
const endIdx = Date.now();
const indexDuration = endIdx - startIdx;

// 4. RUN 2: CGC Alone (Index, No Mesh)
console.log("\n⏱️  RUN 2: CGC Alone (Index, No Mesh)");
console.log("---------------------------------------");
const start2 = Date.now();
// --no-cache disables Mesh, but CGC pruning is active by default in chekr.config.js
run(`node ${chekrPath} run --config chekr.config.js --no-cache`);
const end2 = Date.now();
const cgcDuration = end2 - start2;

// 5. RUN 3: Mesh + CGC (Index + Mesh)
console.log("\n⏱️  RUN 3: Mesh + CGC (Index + Mesh)");
console.log("---------------------------------------");
// We need to run it once to populate the Mesh cache (this is usually how Mesh works)
console.log("Populating Mesh cache...");
run(`node ${chekrPath} run --config chekr.config.js`); 

console.log("Running timed Mesh + CGC...");
const start3 = Date.now();
run(`node ${chekrPath} run --config chekr.config.js`);
const end3 = Date.now();
const combinedDuration = end3 - start3;

console.log("\n📈 DEEP BENCHMARK SUMMARY");
console.log("==========================");
console.log(`1. Raw (No Index, No Mesh):  ${rawDuration}ms`);
console.log(`2. CGC Alone (Index, No Mesh): ${cgcDuration}ms  (${(rawDuration / cgcDuration).toFixed(2)}x vs Raw)`);
console.log(`3. Mesh + CGC (Index + Mesh):  ${combinedDuration}ms  (${(rawDuration / combinedDuration).toFixed(2)}x vs Raw)`);
console.log(`Indexing Time:                ${indexDuration}ms (One-time cost)`);
console.log("==========================");
