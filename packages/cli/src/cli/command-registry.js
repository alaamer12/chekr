import { analysisCommand } from "../commands/analysis.js";
import { fixCommand } from "../commands/fix.js";
import { indexCommand } from "../commands/index.js";
import { initCommand } from "../commands/init.js";
import { installCommand } from "../commands/install.js";
import { listCommand } from "../commands/list.js";
import { pruneCommand } from "../commands/prune.js";
import { publishCommand } from "../commands/publish.js";
import { runCommand } from "../commands/run.js";
import { detailsCommand, listStepCommand } from "../commands/step.js";
import { validateCommand } from "../commands/validate.js";

const booleanOptions = [
  { name: "force", description: "Overwrite existing files" },
  { name: "no-bail", description: "Don't stop on first failed step" },
  { name: "no-cache", description: "Disable result caching" },
  { name: "clear-cache", description: "Clear existing cache before running" },
  { name: "no-parallel", description: "Disable parallel execution" },
  { name: "verbose", description: "Show more detailed output" },
  { name: "changed", description: "Only run on changed files (Git)" },
  { name: "staged", description: "Only run on staged files (Git)" },
  { name: "no-gitignore", description: "Ignore .gitignore files" },
  { name: "pass", description: "Exit with 0 even if checks fail" },
  { name: "keep-on", description: "Keep temporary files after run" },
  { name: "last-run", description: "Use files from the last run" },
  { name: "full", description: "Force a full rebuild" },
  { name: "status", description: "Show graph statistics" },
  { name: "reset", description: "Delete the graph and rebuild" },
  { name: "json", description: "Output in JSON format" },
  { name: "cgc", description: "Enable Code Graph Context (experimental)" },
  { name: "no-cgc", description: "Disable Code Graph Context" },
];

const commonOptions = [
  { name: "config", description: "Path to chekr.config.js" },
  { name: "reporter", description: "Reporter to use (default, compact, json)" },
  { name: "report", description: "Write report to file (auto-detects type)" },
  ...booleanOptions,
];

/** @typedef {{ name: string, type: "boolean" | "value" }} OptionDefinition */
/** @typedef {{ name: string, aliases?: string[], description: string, options?: (string | OptionDefinition)[], positionals?: number, handler?: Function, subcommands?: CommandDefinition[] }} CommandDefinition */

/** @type {CommandDefinition[]} */
export const commandRegistry = [
  {
    name: "run",
    description: "Run checks (default)",
    options: commonOptions,
    positionals: 1,
    handler: runCommand,
  },
  {
    name: "fix",
    description: "Run fixers",
    options: commonOptions,
    positionals: 1,
    handler: fixCommand,
  },
  {
    name: "list",
    description: "List discovered checks",
    options: commonOptions,
    positionals: 1,
    handler: listCommand,
  },
  {
    name: "validate",
    description: "Validate check/fix file contracts",
    options: commonOptions,
    positionals: 1,
    handler: validateCommand,
  },
  {
    name: "init",
    description: "Scaffold .chekr/ and chekr.config.js",
    options: ["force"],
    positionals: 0,
    handler: initCommand,
  },
  {
    name: "publish",
    description: "Publish a check to the marketplace",
    options: ["config", "force"],
    positionals: 1,
    handler: publishCommand,
  },
  {
    name: "install",
    description: "Install a check from the marketplace",
    options: ["config", "force"],
    positionals: 1,
    handler: installCommand,
  },
  {
    name: "analysis",
    aliases: ["analyze"],
    description: "Show recorded analysis metrics and history",
    options: ["analysis-file", "last-run", "limit"],
    positionals: 1,
    handler: analysisCommand,
  },
  {
    name: "prune",
    description: "Delete the cache entirely or for a specific step",
    options: ["config"],
    positionals: 1,
    handler: pruneCommand,
  },
  {
    name: "step",
    description: "Inspect configured steps",
    options: commonOptions,
    positionals: 0,
    subcommands: [
      {
        name: "list",
        description: "List all steps with details",
        options: commonOptions,
        positionals: 0,
        handler: listStepCommand,
      },
    ],
  },
  {
    name: "details",
    description: "Show a step's details and constants",
    options: ["config"],
    positionals: 1,
    handler: detailsCommand,
  },
  {
    name: "index",
    description: "Build/update code graph for faster checks (experimental)",
    options: ["full", "status", "reset", "json"],
    positionals: 0,
    handler: indexCommand,
  },
];

const aliases = new Map(
  commandRegistry.flatMap((command) => (command.aliases ?? []).map((alias) => [alias, command])),
);

export function findCommand(name) {
  return commandRegistry.find((command) => command.name === name) ?? aliases.get(name);
}

export function findSubcommand(command, name) {
  return command.subcommands?.find((subcommand) => subcommand.name === name);
}

export function isKnownOption(name) {
  return (
    name === "help" ||
    name === "version" ||
    name === "details" ||
    commandRegistry.some((command) =>
      command.options?.some(
        (option) => (typeof option === "string" ? option : option.name) === name,
      ),
    )
  );
}

export function getOptionDefinition(name) {
  const option = commandRegistry
    .flatMap((command) => command.options ?? [])
    .find((entry) => (typeof entry === "string" ? entry : entry.name) === name);

  if (!option) return undefined;
  if (typeof option !== "string") {
    return {
      ...option,
      type: booleanOptions.some((b) => b.name === option.name) ? "boolean" : "value",
    };
  }
  return {
    name: option,
    type: booleanOptions.some((b) => b.name === option) ? "boolean" : "value",
  };
}
