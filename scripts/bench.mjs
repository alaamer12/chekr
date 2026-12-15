#!/usr/bin/env node
/**
 * Chekr benchmark harness.
 *
 * Generates two synthetic workspaces under scratch/ and (with --run) times
 * cold and warm `chekr run` executions against dist/bin.js:
 *
 *   bench-dup: 180 files, 30 duplicated-function groups -> ~500 findings
 *   bench-io:  400 trivial files + a single cheap checker -> IO-bound scan
 *
 * Usage:
 *   node scripts/bench.mjs           # generate workspaces only
 *   node scripts/bench.mjs --run     # generate, then time cold + warm runs
 *   node scripts/bench.mjs --run --skip-generate   # reuse existing workspaces
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const runBench = process.argv.includes("--run");
const skipGenerate = process.argv.includes("--skip-generate");

const BENCH_DIRS = {
  dup: join(repoRoot, "scratch", "bench-dup"),
  io: join(repoRoot, "scratch", "bench-io"),
};

const DUP_CONFIG = `import { defineConfig } from "../../src/contracts/index.ts";

export default defineConfig({
  targets: {
    source: {
      root: ".",
      mode: "full",
      include: ["src/**/*.js"],
      exclude: [],
      gitignore: false,
    },
  },
  checkers: {
    "function-duplication": {
      module: "../../tests/fixtures/duplication",
      target: "source",
    },
  },
  profiles: {
    review: {
      failFast: false,
      grouping: "none",
      format: "agent",
    },
  },
  invocations: {
    review: { profile: "review" },
  },
});
`;

const IO_CONFIG = `import { defineConfig } from "../../src/contracts/index.ts";

export default defineConfig({
  targets: {
    source: {
      root: ".",
      mode: "full",
      include: ["src/**/*.js"],
      exclude: [],
      gitignore: false,
    },
  },
  checkers: {
    "no-debugger": { module: "./checks/no-debugger.js", target: "source" },
  },
  profiles: {
    review: { failFast: false, grouping: "none", format: "agent" },
  },
  invocations: { review: { profile: "review" } },
});
`;

const NO_DEBUGGER_CHECKER = `import { defineChecker } from "../../../src/contracts/index.ts";

export default defineChecker({
  name: "no-debugger",
  description: "Reject debugger statements",
  run({ files }) {
    const issues = [];
    for (const file of files) {
      if (file.status !== "present") continue;
      file.text.split("\\n").forEach((line, index) => {
        if (!/\\bdebugger\\s*;/.test(line)) return;
        issues.push({
          issueId: "debugger-statement",
          rule: "no-debugger",
          message: "Remove the debugger statement",
          severity: "error",
          fixStrategy: "remove-debugger",
          occurrences: [{ file: file.path, line: index + 1 }],
        });
      });
    }
    return { issues };
  },
});
`;

function generateDupBench(dir) {
  const srcDir = join(dir, "src");
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(dir, "chekr.config.js"), DUP_CONFIG);

  // 30 duplicate groups x 4 files = 120 files with cross-file duplicated functions
  for (let g = 0; g < 30; g++) {
    for (let v = 0; v < 4; v++) {
      const name = `metric_${g}_${v}`;
      const a = `alpha${g}${v}`;
      const b = `beta${g}${v}`;
      const c = `gamma${g}${v}`;
      const code = `export function ${name}(rows) {
  let ${a} = 0;
  let ${b} = 1;
  for (const row of rows) {
    ${a} += row.value * ${b};
    ${b} = (${b} + ${a}) % 97;
  }
  const ${c} = ${a} / Math.max(${b}, 1);
  return { total: ${a}, ratio: ${c}, ok: ${c} > 0 };
}

export function helper_${name}(x) {
  if (x <= 0) return 0;
  let acc = x;
  for (let i = 0; i < 3; i++) {
    acc = acc * 2 + i;
  }
  return acc - x;
}
`;
      writeFileSync(join(srcDir, `f_${g}_${v}.js`), code);
    }
  }
  // 60 unique files to bulk up the walk
  for (let i = 0; i < 60; i++) {
    writeFileSync(
      join(srcDir, `uniq_${i}.js`),
      `export function unique_${i}(n) {\n  return n * ${i + 3} + ${i};\n}\n`,
    );
  }
  return 180;
}

function generateIoBench(dir) {
  const srcDir = join(dir, "src");
  const checksDir = join(dir, "checks");
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(checksDir, { recursive: true });
  writeFileSync(join(dir, "chekr.config.js"), IO_CONFIG);
  writeFileSync(join(checksDir, "no-debugger.js"), NO_DEBUGGER_CHECKER);

  for (let i = 0; i < 400; i++) {
    writeFileSync(
      join(srcDir, `m_${i}.js`),
      `export const value_${i} = ${i * 7 + 1};\nexport function get_${i}() { return value_${i}; }\n`,
    );
  }
  return 400;
}

function generate() {
  for (const dir of Object.values(BENCH_DIRS)) {
    rmSync(join(dir, ".chekr-cache"), { recursive: true, force: true });
  }
  const dupCount = generateDupBench(BENCH_DIRS.dup);
  const ioCount = generateIoBench(BENCH_DIRS.io);
  console.log(`generated bench-dup (${dupCount} files) and bench-io (${ioCount} files)`);
}

function runOnce(cwd) {
  // Non-zero exit is expected: findings make `chekr run` fail by design.
  const result = spawnSync(
    process.execPath,
    [join(repoRoot, "dist", "bin.js"), "run", "--format", "agent"],
    { cwd, encoding: "utf8" },
  );
  if (result.error !== undefined) throw result.error;
  const report = JSON.parse(result.stdout);
  return {
    durationMs: report.summary.durationMs,
    issues: report.issues.length,
    occurrences: report.summary.occurrences,
  };
}

function runBenchCase(name, dir) {
  rmSync(join(dir, ".chekr-cache"), { recursive: true, force: true });
  const cold = runOnce(dir);
  const warm1 = runOnce(dir);
  const warm2 = runOnce(dir);
  console.log(
    `${name}: cold=${cold.durationMs}ms (${cold.issues} issues, ${cold.occurrences} occ) ` +
      `warm=${warm1.durationMs}ms/${warm2.durationMs}ms`,
  );
}

if (!skipGenerate) generate();

const binPath = join(repoRoot, "dist", "bin.js");
if (!existsSync(binPath)) {
  console.error("dist/bin.js not found - run `bun run build` first.");
  process.exit(1);
}

if (runBench) {
  runBenchCase("bench-dup", BENCH_DIRS.dup);
  runBenchCase("bench-io", BENCH_DIRS.io);
}
