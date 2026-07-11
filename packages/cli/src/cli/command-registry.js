import { analysisCommand } from "../commands/analysis.js";
import { fixCommand } from "../commands/fix.js";
import { initCommand } from "../commands/init.js";
import { installCommand } from "../commands/install.js";
import { listCommand } from "../commands/list.js";
import { pruneCommand } from "../commands/prune.js";
import { publishCommand } from "../commands/publish.js";
import { runCommand } from "../commands/run.js";
import { detailsCommand, listStepCommand } from "../commands/step.js";
import { validateCommand } from "../commands/validate.js";

const booleanOptions = ["force", "no-bail", "no-cache", "clear-cache", "no-parallel", "verbose", "changed", "staged", "no-gitignore", "pass", "keep-on", "last-run"];
const commonOptions = [
  "config", "reporter", "report", "ignore-marker", "gitignore", "checks-dir", "fixes-dir", "concurrency",
  "skip", "only", "exclude", "include", "ignore-path", "steps", "disable", "enable", "large-diff-threshold",
  ...booleanOptions,
];

/** @typedef {{ name: string, type: "boolean" | "value" }} OptionDefinition */
/** @typedef {{ name: string, aliases?: string[], description: string, options?: (string | OptionDefinition)[], positionals?: number, handler?: Function, subcommands?: CommandDefinition[] }} CommandDefinition */

/** @type {CommandDefinition[]} */
export const commandRegistry = [
  { name: "run", description: "Run checks (default)", options: commonOptions, positionals: 1, handler: runCommand },
  { name: "fix", description: "Run fixers", options: commonOptions, positionals: 1, handler: fixCommand },
  { name: "list", description: "List discovered checks", options: commonOptions, positionals: 1, handler: listCommand },
  { name: "validate", description: "Validate check/fix file contracts", options: commonOptions, positionals: 1, handler: validateCommand },
  { name: "init", description: "Scaffold .chekr/ and chekr.config.js", options: ["force"], positionals: 0, handler: initCommand },
  { name: "publish", description: "Publish a check to the marketplace", options: ["config", "force"], positionals: 1, handler: publishCommand },
  { name: "install", description: "Install a check from the marketplace", options: ["config", "force"], positionals: 1, handler: installCommand },
  { name: "analysis", aliases: ["analyze"], description: "Show recorded analysis metrics and history", options: ["analysis-file", "last-run", "limit"], positionals: 1, handler: analysisCommand },
  { name: "prune", description: "Delete the cache entirely or for a specific step", options: ["config"], positionals: 1, handler: pruneCommand },
  {
    name: "step",
    description: "Inspect configured steps",
    options: commonOptions,
    positionals: 0,
    subcommands: [{ name: "list", description: "List all steps with details", options: commonOptions, positionals: 0, handler: listStepCommand }],
  },
  { name: "details", description: "Show a step's details and constants", options: ["config"], positionals: 1, handler: detailsCommand },
];

const aliases = new Map(commandRegistry.flatMap((command) => (command.aliases ?? []).map((alias) => [alias, command])));

export function findCommand(name) {
  return commandRegistry.find((command) => command.name === name) ?? aliases.get(name);
}

export function findSubcommand(command, name) {
  return command.subcommands?.find((subcommand) => subcommand.name === name);
}

export function isKnownOption(name) {
  return name === "help" || name === "version" || name === "details" || commandRegistry.some((command) => command.options?.some((option) => (typeof option === "string" ? option : option.name) === name));
}

export function getOptionDefinition(name) {
  const option = commandRegistry.flatMap((command) => command.options ?? []).find((entry) => (typeof entry === "string" ? entry : entry.name) === name);
  return typeof option === "string" ? { name: option, type: booleanOptions.includes(option) ? "boolean" : "value" } : option;
}