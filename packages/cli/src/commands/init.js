import { lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CliError, errorMessage } from "../cli/errors.js";

export const CONFIG_TEMPLATE = `import { defineConfig } from "@chekr/cli";

export default defineConfig({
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

export const CHECKER_TEMPLATE = `import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "example",
  description: "Report TODO comments",
  run({ files }) {
    const issues = [];

    for (const file of files) {
      if (file.status !== "present" || file.text === null) continue;

      file.text.split("\\n").forEach((line, index) => {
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
  const checksDirectory = join(context.cwd, ".chekr", "checks");
  const files = [
    {
      relative: "chekr.config.js",
      path: join(context.cwd, "chekr.config.js"),
      content: CONFIG_TEMPLATE,
    },
    {
      relative: ".chekr/checks/example.js",
      path: join(checksDirectory, "example.js"),
      content: CHECKER_TEMPLATE,
    },
  ];

  const existing = new Map();
  const conflicts = [];
  for (const file of files) {
    const info = await entryInfo(file.path);
    existing.set(file.path, info);
    if (info && !force) conflicts.push(file.relative);
    if (info && !info.isFile()) {
      throw new CliError(`Cannot overwrite non-file scaffold path: ${file.relative}`, {
        code: "init-conflict",
      });
    }
  }
  if (conflicts.length > 0) {
    throw new CliError(
      `Scaffold already exists: ${conflicts.join(", ")}. Use --force to overwrite.`,
      { code: "init-conflict" },
    );
  }

  for (const directory of [join(context.cwd, ".chekr"), checksDirectory]) {
    const info = await entryInfo(directory);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) {
      throw new CliError(`Scaffold directory is not a regular directory: ${directory}`, {
        code: "init-conflict",
      });
    }
  }

  const created = [];
  try {
    await mkdir(checksDirectory, { recursive: true });
    for (const file of files) {
      await writeFile(file.path, file.content, { encoding: "utf8", flag: force ? "w" : "wx" });
      if (!existing.get(file.path)) created.push(file.path);
    }
  } catch (error) {
    await Promise.all(created.map((path) => unlink(path).catch(() => {})));
    if (error instanceof CliError) throw error;
    throw new CliError(`Failed to initialize chekr: ${errorMessage(error)}`, {
      code: "init",
      cause: error,
    });
  }

  return {
    exitCode: 0,
    stdout: files.map((file) => `Created ${file.relative}\n`).join(""),
    stderr: "",
  };
}
