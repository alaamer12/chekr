import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = execFileSync("bun", ["pm", "pack", "--dry-run", "--ignore-scripts"], {
  cwd: ROOT,
  encoding: "utf8",
});
const files = new Set(
  [...output.matchAll(/^packed\s+\S+\s+(.+)$/gm)].map((match) => match[1].trim()),
);

const required = [
  "dist/bin.js",
  "dist/index.js",
  "dist/index.d.ts",
  "dist/contracts/index.js",
  "dist/contracts/index.d.ts",
  "dist/core/engine.js",
  "dist/core/execute.js",
  "dist/model/index.js",
  "dist/reporters/index.js",
];

for (const file of required) {
  if (!files.has(file)) {
    throw new Error(`Package is missing ${file}\n${output}`);
  }
}

for (const file of files) {
  if (file.startsWith("src/") || file.startsWith("__tests__/") || file.startsWith("__fixtures__/")) {
    throw new Error(`Package still contains source path ${file}\n${output}`);
  }
}

console.log("Bun package dry-run OK — vNext public surface is packaged");
