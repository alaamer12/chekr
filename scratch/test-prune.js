import { AnalysisManager } from "../packages/cli/src/lib/analysis-manager.js";
import { writeFile, unlink } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";

// Setup: Mock storage helper (copying structure from packages/cli/src/lib/core/analysis/storage.js to avoid issues with dependencies)
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY = crypto.scryptSync("chekr-analysis-secret-key", "chekr-salt", 32);

async function mockSaveAnalysis(filePath, data) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  const json = JSON.stringify(data);
  const encrypted = Buffer.concat([cipher.update(json, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const buffer = Buffer.concat([iv, tag, encrypted]);
  await writeFile(filePath, buffer);
}

const mockFile = path.resolve("./scratch/test-analysis.data");

async function runTest() {
  console.log("Setting up mock analysis data...");
  const mockData = {
    runs: [
      { stepId: "check_a", name: "Check A", timestamp: new Date(Date.now() - 100000000).toISOString() },
      { stepId: "check_b", name: "Check B", timestamp: new Date().toISOString() },
    ],
    aggregates: {}
  };
  await mockSaveAnalysis(mockFile, mockData);

  const manager = new AnalysisManager(mockFile);
  
  console.log("Pruning Check A...");
  const pruned = await manager.prune({ stepId: "check_a" });
  console.log(`Pruned ${pruned} records.`);
  
  const data = await manager.load();
  if (data.runs.length === 1 && data.runs[0].stepId === "check_b") {
    console.log("PASS: Check A pruned correctly.");
  } else {
    console.error("FAIL: Pruning failed.");
    console.log(data.runs);
    process.exit(1);
  }

  console.log("Pruning All...");
  await manager.prune({ all: true });
  const data2 = await manager.load();
  if (data2.runs.length === 0) {
    console.log("PASS: All records pruned correctly.");
  } else {
    console.error("FAIL: All pruning failed.");
    process.exit(1);
  }

  await unlink(mockFile);
  console.log("Test finished.");
}

runTest().catch(console.error);
