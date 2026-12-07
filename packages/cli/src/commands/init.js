import { lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { initConflictError, isChekrError } from "../errors/index.js";

export const CONFIG_TEMPLATE = `import { defineConfig } from "@chekr/cli";

export default defineConfig({
  concurrency: "auto",
  isolation: "worker",
  targets: {
    source: {
      root: ".",
      include: ["src/**/*.{js,jsx,ts,tsx}"],
      exclude: ["node_modules/**", "dist/**"],
      gitignore: true,
    },
  },
  checkers: {
    example: {
      module: "./.chekr/checks/example.js",
      target: "source",
    },
  },
});
`;

export const CONFIG_TS_TEMPLATE = `import { defineConfig } from "@chekr/cli";

export default defineConfig({
  concurrency: "auto",
  isolation: "worker",
  targets: {
    source: {
      root: ".",
      include: ["src/**/*.{js,jsx,ts,tsx}"],
      exclude: ["node_modules/**", "dist/**"],
      gitignore: true,
    },
  },
  checkers: {
    example: {
      module: "./.chekr/checks/example.ts",
      target: "source",
    },
  },
});
`;

export const CHECKER_TEMPLATE = `/**
 * Scans source files for unresolved TODO markers before merge.
 * Replace or split into child checkers as your project rules grow.
 */
import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "example",
  description: "Report TODO comments",
  run({ files, signal }) {
    const issues = [];

    for (const file of files) {
      if (file.status !== "present" || file.text === null) continue;
      signal.throwIfAborted();

      file.text.split("\n").forEach((line, index) => {
        if (!line.includes("TODO")) return;
        issues.push({
          issueId: "todo",
          rule: "todo",
          message: "Resolve the TODO comment",
          severity: "warning",
          occurrences: [{ file: file.path, line: index + 1 }],
        });
      });
    }

    return { issues };
  },
});
`;

export const CHECKER_TS_TEMPLATE = `/**
 * Scans source files for unresolved TODO markers before merge.
 * Written in TypeScript — executed natively on Bun / Node 22.6+ or via CHEKR's TS loader.
 */
import { defineChecker } from "@chekr/cli/contracts";

interface TodoFinding {
  issueId: string;
  rule: string;
  message: string;
  severity: "info" | "warning" | "error";
  occurrences: Array<{ file: string; line: number }>;
}

export default defineChecker({
  name: "example",
  description: "Report TODO comments",
  run({ files, signal }) {
    const issues: TodoFinding[] = [];

    for (const file of files) {
      if (file.status !== "present" || file.text === null) continue;
      signal.throwIfAborted();

      file.text.split("\n").forEach((line: string, index: number) => {
        if (!line.includes("TODO")) return;
        issues.push({
          issueId: "todo",
          rule: "todo",
          message: "Resolve the TODO comment",
          severity: "warning",
          occurrences: [{ file: file.path, line: index + 1 }],
        });
      });
    }

    return { issues };
  },
});
`;

async function entryInfo(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function initCommand(parsed, context) {
  const force = parsed.flags.force === true;
  const useTs = parsed.flags.ts === true;
  const defaultConfigName = useTs ? "chekr.config.ts" : "chekr.config.js";
  const configAbsolute = resolve(context.cwd, parsed.flags.config ?? defaultConfigName);
  const configRelative = relative(context.cwd, configAbsolute) || defaultConfigName;
  const checksDirectory = join(context.cwd, ".chekr", "checks");
  const checkerFilename = useTs ? "example.ts" : "example.js";

  const files = [
    {
      relative: configRelative,
      path: configAbsolute,
      content: useTs ? CONFIG_TS_TEMPLATE : CONFIG_TEMPLATE,
    },
    {
      relative: `.chekr/checks/${checkerFilename}`,
      path: join(checksDirectory, checkerFilename),
      content: useTs ? CHECKER_TS_TEMPLATE : CHECKER_TEMPLATE,
    },
  ];

  const existing = new Map();
  const conflicts = [];
  for (const file of files) {
    const info = await entryInfo(file.path);
    existing.set(file.path, info);
    if (info && !force) conflicts.push(file.relative);
    if (info && !info.isFile()) {
      throw initConflictError(`Cannot overwrite non-file scaffold path: ${file.relative}`);
    }
  }
  if (conflicts.length > 0) {
    throw initConflictError(`Scaffold already exists: ${conflicts.join(", ")}.`);
  }

  for (const directory of [dirname(configAbsolute), join(context.cwd, ".chekr"), checksDirectory]) {
    const info = await entryInfo(directory);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) {
      throw initConflictError(`Scaffold directory is not a regular directory: ${directory}`);
    }
  }

  const created = [];
  try {
    await mkdir(dirname(configAbsolute), { recursive: true });
    await mkdir(checksDirectory, { recursive: true });
    for (const file of files) {
      await writeFile(file.path, file.content, { encoding: "utf8", flag: force ? "w" : "wx" });
      if (!existing.get(file.path)) created.push(file.path);
    }
  } catch (error) {
    await Promise.all(created.map((path) => unlink(path).catch(() => {})));
    if (isChekrError(error)) throw error;
    throw initConflictError("Failed to initialize chekr scaffold", { cause: error });
  }

  return {
    exitCode: 0,
    stdout: files.map((file) => `Created ${file.relative}\n`).join(""),
    stderr: "",
  };
}
