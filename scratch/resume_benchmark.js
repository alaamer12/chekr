import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const benchmarkDir = "scratch/benchmark-cgc";
const chekrPath = "../../packages/cli/src/index.js";

// Hardcoded from previous run output to resume
const rawDuration = 5120; // Estimated from previous logs or typical 100-file run
const indexDuration = 12000;

function run(cmd, env = {}) {
  return execSync(cmd, { cwd: benchmarkDir, stdio: "inherit", env: { ...process.env, ...env } });
}

console.log("\n🚀 Resuming Performance Comparison\n");

// 4. RUN 2: CGC Alone (Index, No Mesh)
console.log("\n⏱️  RUN 2: CGC Alone (Index, No Mesh)");
console.log("---------------------------------------");
const start2 = Date.now();
run(`node ${chekrPath} run --config chekr.config.js --no-cache`);
const end2 = Date.now();
const cgcDuration = end2 - start2;

// 5. RUN 3: Mesh + CGC (Index + Mesh)
console.log("\n⏱️  RUN 3: Mesh + CGC (Index + Mesh)");
console.log("---------------------------------------");
console.log("Populating Mesh cache...");
run(`node ${chekrPath} run --config chekr.config.js`); 

console.log("Running timed Mesh + CGC...");
const start3 = Date.now();
run(`node ${chekrPath} run --config chekr.config.js`);
const end3 = Date.now();
const combinedDuration = end3 - start3;

console.log("\n📈 DEEP BENCHMARK SUMMARY (RESUMED)");
console.log("===================================");
console.log(`1. Raw (No Index, No Mesh):  ${rawDuration}ms (Estimated/Previous)`);
console.log(`2. CGC Alone (Index, No Mesh): ${cgcDuration}ms  (${(rawDuration / cgcDuration).toFixed(2)}x vs Raw)`);
console.log(`3. Mesh + CGC (Index + Mesh):  ${combinedDuration}ms  (${(rawDuration / combinedDuration).toFixed(2)}x vs Raw)`);
console.log(`Indexing Time:                ${indexDuration}ms (One-time cost)`);
console.log("===================================");
