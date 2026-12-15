import type { CliCommand, PackageVersion } from "../types/index.ts";

const COMMANDS: Readonly<Record<CliCommand, string>> = {
  run: "Run registered checkers (default)",
  list: "List registered checkers, child trees, docstrings, and parameters",
  validate: "Validate config and checker descriptors without running checks",
  init: "Scaffold a minimal JS or TS config and example checker",
};

const RUN_OPTIONS: readonly (readonly [string, string])[] = [
  ["--config <path>", "Path to chekr.config.js or chekr.config.ts"],
  ["--checker <name|parent/child>", "Run only specific checker(s) or child(ren) (repeatable)"],
  ["--param <checker.name=value>", "Override a typed checker or child parameter (repeatable)"],
  ["--path <directory>", "Use a different project working directory"],
  ["--changed", "Run selected targets against changed Git files"],
  ["--staged", "Run selected targets against staged Git files"],
  ["--concurrency <n|auto>", "Parallel worker/process limit (default: auto)"],
  ["--isolation <worker|process|inline>", "Execution isolation mode (default: worker)"],
  ["--no-cache", "Bypass the SQLite incremental result & per-file cache"],
  ["--timeout <ms>", "Per-worker stall timeout in milliseconds (default: 120000)"],
  ["--fail-fast", "Stop after the first failed or errored checker"],
  ["--group-by <mode>", "auto, none, rule, fixStrategy, checker, or severity"],
  ["--format <agent|terminal>", "Report format (default: terminal for TTY, agent otherwise)"],
  ["--progress", "Stream live execution tree progress to stderr"],
  ["--no-progress", "Disable live progress output on stderr"],
  ["--debug", "Include internal error diagnostics and cause chains"],
];

function optionLines(options: readonly (readonly [string, string])[]): string {
  const width = Math.max(...options.map(([name]) => name.length));
  return options.map(([name, description]) => `  ${name.padEnd(width)}  ${description}`).join("\n");
}

export function renderGlobalHelp(version: PackageVersion): string {
  const commands = (Object.entries(COMMANDS) as Array<[CliCommand, string]>)
    .map(([name, description]) => `  ${name.padEnd(10)}${description}`)
    .join("\n");

  return `chekr v${version} — parallel project rule runner (TypeScript 7 & ESM)

Usage:
  chekr [run] [invocation] [options]
  chekr <command> [options]

Commands:
${commands}

Global options:
  --config <path>  Path to chekr.config.js or chekr.config.ts
  --debug          Include internal error diagnostics
  --help, -h       Show help
  --version, -v    Show version

Run options:
${optionLines(RUN_OPTIONS)}`;
}

export function renderCommandHelp(version: PackageVersion, command: CliCommand): string {
  const description = COMMANDS[command];
  const usage =
    command === "run" ? "chekr run [invocation] [options]" : `chekr ${command} [options]`;
  const options: Array<readonly [string, string]> =
    command === "run"
      ? [...RUN_OPTIONS]
      : [
          ["--config <path>", "Path to chekr.config.js or chekr.config.ts"],
          ["--debug", "Include internal error diagnostics"],
        ];
  if (command === "init") {
    options.push(["--ts", "Scaffold TypeScript config and example checker (.ts)"]);
    options.push(["--force", "Overwrite existing scaffold files"]);
  }
  options.push(["--help, -h", "Show help"]);

  return `chekr v${version} — ${description}

Usage:
  ${usage}

Options:
${optionLines(options)}`;
}
