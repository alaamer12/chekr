import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfig } from "../core/config/index.js";
import { parseParamOverrides } from "./checkers.js";
import { CliError, errorMessage, UsageError } from "./errors.js";
import { singleLine } from "./text.js";

const GROUPING_MODES = new Set(["auto", "none", "rule", "fixStrategy", "checker", "severity"]);
const OUTPUT_FORMATS = new Set(["agent", "terminal"]);

export async function loadConfigForCommand(cwd, configPath) {
  try {
    return await loadConfig(cwd, configPath);
  } catch (error) {
    throw new CliError(errorMessage(error), { code: "config-load", cause: error });
  }
}

function requireInvocation(config, invocationName) {
  if (invocationName === undefined) return undefined;
  if (!config.invocations || !Object.hasOwn(config.invocations, invocationName)) {
    throw new CliError(`Unknown invocation "${invocationName}"`, { code: "config" });
  }
  return config.invocations[invocationName];
}

function profileFor(config, invocationName) {
  const invocation = requireInvocation(config, invocationName);
  if (invocation?.profile === undefined) return undefined;
  return config.profiles[invocation.profile];
}

function selectedTargetNames(config, invocationName) {
  const invocation = requireInvocation(config, invocationName);
  const selectedCheckers = new Set(invocation?.checkers ?? Object.keys(config.checkers));
  const names = new Set();

  for (const [name, registration] of Object.entries(config.checkers)) {
    if (selectedCheckers.has(name)) names.add(registration.target);
  }
  for (const name of Object.keys(invocation?.targets ?? {})) names.add(name);
  return [...names];
}

function parseGrouping(value) {
  if (value === "auto" || value === "none") return value;
  if (GROUPING_MODES.has(value)) return { by: value };
  throw new UsageError(
    `Invalid value for --group-by: "${value}"; expected auto, none, rule, fixStrategy, checker, or severity`,
  );
}

function parseFormat(value) {
  if (!OUTPUT_FORMATS.has(value)) {
    throw new UsageError(`Invalid value for --format: "${value}"; expected agent or terminal`);
  }
  return value;
}

function formatProgress(checker, update) {
  const name = singleLine(checker || "targets");
  const phase = singleLine(update.phase);
  return `[${name}] ${phase} ${update.completed}/${update.total}\n`;
}

export async function createRunOptions(parsed, context) {
  const grouping =
    parsed.flags["group-by"] === undefined ? undefined : parseGrouping(parsed.flags["group-by"]);
  const format = parsed.flags.format === undefined ? undefined : parseFormat(parsed.flags.format);
  const cwd = resolve(context.cwd, parsed.flags.path ?? ".");
  try {
    const info = await stat(cwd);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch (error) {
    throw new CliError(`Invalid --path "${parsed.flags.path ?? "."}": ${errorMessage(error)}`, {
      code: "target",
      cause: error,
    });
  }

  const config = await loadConfigForCommand(cwd, parsed.flags.config);
  const options = { cwd };
  if (parsed.flags.config !== undefined) options.configPath = parsed.flags.config;
  if (parsed.invocation !== undefined) options.invocation = parsed.invocation;
  if (context.signal !== undefined) options.signal = context.signal;

  const assignments = parsed.flags.param ?? [];
  if (assignments.length > 0) {
    options.params = await parseParamOverrides(assignments, config, cwd);
  }
  if (parsed.flags["fail-fast"] === true) options.failFast = true;
  if (grouping !== undefined) options.grouping = grouping;
  if (format !== undefined) options.format = format;

  if (parsed.flags.changed === true || parsed.flags.staged === true) {
    const mode = parsed.flags.changed === true ? "changed" : "staged";
    options.targets = Object.fromEntries(
      selectedTargetNames(config, parsed.invocation).map((name) => [name, mode]),
    );
  }

  const progress = [];
  if (parsed.flags.progress === true) {
    options.onProgress = (checker, update) => {
      progress.push(formatProgress(checker, update));
    };
  }

  return { options, config, progress };
}

export function resolveOutputFormat(config, invocationName, override, isTTY = false) {
  return override ?? profileFor(config, invocationName)?.format ?? (isTTY ? "terminal" : "agent");
}
