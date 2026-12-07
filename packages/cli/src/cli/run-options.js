import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfig } from "../core/config/index.js";
import {
  configLoadError,
  isChekrError,
  targetConfigError,
  unknownReferenceError,
  usageError,
} from "../errors/index.js";
import { parseParamOverrides } from "./checkers.js";
import { createLiveRenderer } from "./live-renderer.js";

const GROUPING_MODES = new Set(["auto", "none", "rule", "fixStrategy", "checker", "severity"]);
const OUTPUT_FORMATS = new Set(["agent", "terminal"]);
const ISOLATION_MODES = new Set(["worker", "process", "inline"]);

export async function loadConfigForCommand(cwd, configPath) {
  try {
    return await loadConfig(cwd, configPath);
  } catch (error) {
    if (isChekrError(error)) throw error;
    throw configLoadError(configPath ?? "chekr.config.js", error);
  }
}

function requireInvocation(config, invocationName) {
  if (invocationName === undefined) return undefined;
  if (!config.invocations || !Object.hasOwn(config.invocations, invocationName)) {
    throw unknownReferenceError("invocation", invocationName, "CLI");
  }
  return config.invocations[invocationName];
}

function profileFor(config, invocationName) {
  const invocation = requireInvocation(config, invocationName);
  if (invocation?.profile === undefined) return undefined;
  return config.profiles[invocation.profile];
}

function selectedTargetNames(config, invocationName, explicitCheckers) {
  const invocation = requireInvocation(config, invocationName);
  const selectedRefs = new Set(
    explicitCheckers ?? invocation?.checkers ?? Object.keys(config.checkers),
  );
  const names = new Set();

  for (const [name, registration] of Object.entries(config.checkers)) {
    const matches =
      selectedRefs.has(name) || [...selectedRefs].some((ref) => ref.startsWith(`${name}/`));
    if (matches) {
      names.add(registration.target);
      for (const childCfg of Object.values(registration.children ?? {})) {
        if (childCfg.target) names.add(childCfg.target);
      }
    }
  }
  for (const name of Object.keys(invocation?.targets ?? {})) names.add(name);
  return [...names];
}

function parseGrouping(value) {
  if (value === "auto" || value === "none") return value;
  if (GROUPING_MODES.has(value)) return { by: value };
  throw usageError(
    `Invalid value for --group-by: "${value}"; expected auto, none, rule, fixStrategy, checker, or severity`,
  );
}

function parseFormat(value) {
  if (!OUTPUT_FORMATS.has(value)) {
    throw usageError(`Invalid value for --format: "${value}"; expected agent or terminal`);
  }
  return value;
}

function parseConcurrencyFlag(value) {
  if (value === "auto") return "auto";
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw usageError(
      `Invalid value for --concurrency: "${value}"; expected "auto" or a positive integer`,
    );
  }
  return parsed;
}

function parseIsolationFlag(value) {
  if (!ISOLATION_MODES.has(value)) {
    throw usageError(
      `Invalid value for --isolation: "${value}"; expected worker, process, or inline`,
    );
  }
  return value;
}

export async function createRunOptions(parsed, context) {
  const grouping =
    parsed.flags["group-by"] === undefined ? undefined : parseGrouping(parsed.flags["group-by"]);
  const formatOverride =
    parsed.flags.format === undefined ? undefined : parseFormat(parsed.flags.format);
  const concurrency =
    parsed.flags.concurrency === undefined
      ? undefined
      : parseConcurrencyFlag(parsed.flags.concurrency);
  const isolation =
    parsed.flags.isolation === undefined ? undefined : parseIsolationFlag(parsed.flags.isolation);

  const cwd = resolve(context.cwd, parsed.flags.path ?? ".");
  try {
    const info = await stat(cwd);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch (error) {
    throw targetConfigError(`Invalid --path "${parsed.flags.path ?? "."}"`, { cause: error });
  }

  const config = await loadConfigForCommand(cwd, parsed.flags.config);
  const resolvedFormat = resolveOutputFormat(
    config,
    parsed.invocation,
    formatOverride,
    context.isTTY,
  );

  const options = {
    cwd,
    includeSources: resolvedFormat === "terminal",
    debug: parsed.flags.debug === true || process.env.CHEKR_DEBUG === "1",
  };
  if (parsed.flags.config !== undefined) options.configPath = parsed.flags.config;
  if (parsed.invocation !== undefined) options.invocation = parsed.invocation;
  if (parsed.flags.checker !== undefined) options.checkers = parsed.flags.checker;
  if (context.signal !== undefined) options.signal = context.signal;

  const assignments = parsed.flags.param ?? [];
  if (assignments.length > 0) {
    options.params = await parseParamOverrides(assignments, config, cwd);
  }
  if (parsed.flags["fail-fast"] === true) options.failFast = true;
  if (grouping !== undefined) options.grouping = grouping;
  if (formatOverride !== undefined) options.format = formatOverride;
  if (concurrency !== undefined) options.concurrency = concurrency;
  if (isolation !== undefined) options.isolation = isolation;

  if (parsed.flags.changed === true || parsed.flags.staged === true) {
    const mode = parsed.flags.changed === true ? "changed" : "staged";
    options.targets = Object.fromEntries(
      selectedTargetNames(config, parsed.invocation, parsed.flags.checker).map((name) => [
        name,
        mode,
      ]),
    );
  }

  const progressEnabled =
    parsed.flags.progress === true
      ? true
      : parsed.flags["no-progress"] === true
        ? false
        : resolvedFormat === "terminal" && context.isStderrTTY === true;

  const bufferedStderr = [];
  const writeStderr = context.writeStderr
    ? (chunk) => context.writeStderr(chunk)
    : (chunk) => bufferedStderr.push(chunk);

  const live = createLiveRenderer({
    write: writeStderr,
    isTTY: Boolean(context.isStderrTTY),
    enabled: progressEnabled,
  });

  if (progressEnabled) {
    options.onProgress = (checker, update) => live.onProgress(checker, update);
    options.onEvent = (event) => live.onEvent(event);
  }

  return { options, config, format: resolvedFormat, bufferedStderr };
}

export function resolveOutputFormat(config, invocationName, override, isTTY = false) {
  return override ?? profileFor(config, invocationName)?.format ?? (isTTY ? "terminal" : "agent");
}
