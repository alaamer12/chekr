#!/usr/bin/env node

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgv } from "./argv/parse-argv.js";
import { fixCommand } from "./commands/fix.js";
import { initCommand } from "./commands/init.js";
import { installCommand } from "./commands/install.js";
import { listCommand } from "./commands/list.js";
import { pruneCommand } from "./commands/prune.js";
import { publishCommand } from "./commands/publish.js";
import { runCommand } from "./commands/run.js";
import { detailsCommand, listStepCommand } from "./commands/step.js";
import { validateCommand } from "./commands/validate.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

function printHelp() {
  console.log(`chekr v${pkg.version} — project rule runner

Usage:
  chekr [command] [options] [path]

Commands:
  run        Run checks (default)
  list       List discovered checks
  validate   Validate check/fix file contracts
  init       Scaffold .chekr/ and chekr.config.js
  publish    Publish a check to the marketplace
             Usage: chekr publish <check-id>
  install    Install a check from the marketplace
             Usage: chekr install <check-id> [--force]
  fix        Run fixers (not yet implemented)
  prune      Delete the cache entirely or for a specific step
             Usage: chekr prune <selector | "all">
  --details  Show a step's details and its configurable constants
             Usage: chekr --details <selector>
  step list  List all steps with inline descriptions and configuration values

Step selectors:
  A <selector> targets one step by its id (check_raw_colors), its bare id
  (raw_colors), its name (raw-colors), or its step number (6). Accepted by
  --only / --skip / --steps / --disable / --enable, prune, and --details.

Per-step config overrides:
  Rules may declare tunable constants; override one step's value for a single
  run with --<selector>.<KEY>=<value>, e.g.:
    chekr run --check_raw_colors.THRESHOLD=90 --6.WEIGHT=5
  Same-named constants in different steps are overridden independently. Use a
  JSON value for arrays/objects, e.g. --raw_colors.ALLOWED='["a","b"]'.
  Run "chekr --details <selector>" to list a step's constants and defaults.

Options:
  --config <file>         Config file path
  --force                 Force overwrite on install
  --no-bail               Run all steps after failures
  --no-cache              Disable result caching
  --clear-cache           Delete cache directory before run
  --concurrency <N>       Parallel worker count
  --no-parallel           Run files sequentially
  --reporter <type>       default | json | compact
  --report <file>         Write report to file
  --verbose               Verbose output
  --ignore-marker <s>     Ignore block marker
  --gitignore <path>      Gitignore file path
  --no-gitignore          Disable gitignore filtering
  --checks-dir <path>     Checks directory
  --fixes-dir <path>      Fixes directory
  --changed               Scan changed files only
  --staged                Scan staged files only
  --skip <sel>            Comma-separated step selectors to skip
  --only <sel>            Run only these step selectors
  --steps <sel>           Override step order (selectors)
  --disable <sel>         Disable a step
  --enable <sel>          Enable a step
  --<sel>.<KEY>=<value>   Override a step's config constant for this run
  --keep-on               Skip the large-diff countdown and keep cache as-is
  --large-diff-threshold  File count above which a cross-commit diff triggers a
                          warning countdown (default: 20)
  -h, --help              Show help
  -v, --version           Show version
`);
}

async function main() {
  const cwd = process.cwd();

  try {
    const parsed = parseArgv(process.argv.slice(2));

    if (parsed.version) {
      console.log(pkg.version);
      return;
    }

    const { command, flags, positionals } = parsed;

    if (flags.details !== undefined) {
      await detailsCommand(flags, positionals, cwd);
      return;
    }

    if (parsed.help) {
      printHelp();
      return;
    }

    switch (command) {
      case "run":
        await runCommand(flags, positionals, cwd);
        break;
      case "fix":
        await fixCommand(flags, positionals, cwd);
        break;
      case "list":
        await listCommand(flags, positionals, cwd);
        break;
      case "validate":
        await validateCommand(flags, positionals, cwd);
        break;
      case "init":
        await initCommand(flags, positionals, cwd);
        break;
      case "publish":
        await publishCommand(flags, positionals, cwd);
        break;
      case "install":
        await installCommand(flags, positionals, cwd);
        break;
      case "prune":
        await pruneCommand(flags, positionals, cwd);
        break;
      case "step":
        if (positionals[0] !== "list") {
          console.error("Usage: chekr step list");
          process.exitCode = 1;
          break;
        }
        await listStepCommand(flags, positionals.slice(1), cwd);
        break;
      default:
        console.error(`Unknown command: ${command}`);
        process.exitCode = 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    process.exitCode = 1;
  }
}

main();
