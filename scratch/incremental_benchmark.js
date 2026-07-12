import { execSync } from "node:child_process";
import { existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const benchmarkDir = "scratch/benchmark-cgc";
const chekrPath = "../../packages/cli/src/index.js";

function run(cmd, env = {}) {
  return execSync(cmd, { cwd: benchmarkDir, stdio: "inherit", env: { ...process.env, ...env } });
}

console.log("\n🚀 Starting Incremental Performance Test (1 File Change)\n");

// Ensure Mesh cache is populated
console.log("Ensuring baseline Mesh cache...");
run(`node ${chekrPath} run --config chekr.config.js`);

// Modify one file
const targetFile = join(benchmarkDir, "apps/web/file_2.js");
console.log(`Modifying ${targetFile}...`);
appendFileSync(targetFile, "\n// Incremental change\nexport const extra = () => 'speed';\n");

// RUN: Timed Incremental
console.log("\n⏱️  Incremental Run: Mesh + CGC");
console.log("---------------------------------------");
const start = Date.now();
run(`node ${chekrPath} run --config chekr.config.js`);
const end = Date.now();

console.log(`\n📈 INCREMENTAL RESULT: ${end - start}ms`);
console.log("====================");
