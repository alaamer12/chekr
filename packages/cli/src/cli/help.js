const COMMANDS = {
  run: "Run registered checkers (default)",
  list: "List registered checkers and parameters",
  validate: "Validate config and checker descriptors without running checks",
  init: "Scaffold a minimal config and example checker",
};

const RUN_OPTIONS = [
  ["--config <path>", "Path to chekr.config.js"],
  ["--param checker.name=value", "Override a typed checker parameter (repeatable)"],
  ["--path <directory>", "Use a different project working directory"],
  ["--changed", "Run selected targets against changed Git files"],
  ["--staged", "Run selected targets against staged Git files"],
  ["--fail-fast", "Stop after the first failed or errored checker"],
  ["--group-by <mode>", "auto, none, rule, fixStrategy, checker, or severity"],
  ["--format <agent|terminal>", "Report format (default: terminal for TTY, agent otherwise)"],
  ["--progress", "Write progress updates to stderr"],
];

function optionLines(options) {
  const width = Math.max(...options.map(([name]) => name.length));
  return options.map(([name, description]) => `  ${name.padEnd(width)}  ${description}`).join("\n");
}

export function renderGlobalHelp(version) {
  const commands = Object.entries(COMMANDS)
    .map(([name, description]) => `  ${name.padEnd(10)}${description}`)
    .join("\n");

  return `chekr v${version} — project rule runner

Usage:
  chekr [run] [invocation] [options]
  chekr <command> [options]

Commands:
${commands}

Global options:
  --config <path>  Path to chekr.config.js
  --help, -h       Show help
  --version, -v    Show version

Run options:
${optionLines(RUN_OPTIONS)}`;
}

export function renderCommandHelp(version, command) {
  const description = COMMANDS[command];
  const usage =
    command === "run" ? "chekr run [invocation] [options]" : `chekr ${command} [options]`;
  const options =
    command === "run" ? [...RUN_OPTIONS] : [["--config <path>", "Path to chekr.config.js"]];
  if (command === "init") {
    options.push(["--force", "Overwrite existing scaffold files"]);
  }
  options.push(["--help, -h", "Show help"]);

  return `chekr v${version} — ${description}

Usage:
  ${usage}

Options:
${optionLines(options)}`;
}
