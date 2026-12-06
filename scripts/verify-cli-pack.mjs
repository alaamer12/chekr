import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "packages", "cli");
const output = execFileSync("bun", ["pm", "pack", "--dry-run", "--ignore-scripts"], {
  cwd: CLI,
  encoding: "utf8",
});
const files = new Set(
  [...output.matchAll(/^packed\s+\S+\s+(.+)$/gm)].map((match) => match[1].trim()),
);

const required = [
  "src/bin.js",
  "src/index.js",
  "src/contracts/index.js",
  "src/core/engine.js",
  "src/core/execute.js",
  "src/model/index.js",
  "src/reporters/index.js",
  "types/contracts.d.ts",
];

for (const file of required) {
  if (!files.has(file)) {
    throw new Error(`Package is missing ${file}\n${output}`);
  }
}

for (const file of files) {
  if (file.startsWith("src/lib/") || file.startsWith("src/argv/") || file === "src/engine.js") {
    throw new Error(`Package still contains legacy path ${file}\n${output}`);
  }
}

console.log("Bun package dry-run OK — vNext public surface is packaged");
