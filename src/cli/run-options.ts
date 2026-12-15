import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfig } from "../core/config/index.ts";
import {
  configLoadError,
  isChekrError,
  targetConfigError,
  unknownReferenceError,
  usageError,
} from "../errors/index.ts";
import {
  type ChekrConfig,
  type CliContext,
  type ConcurrencySetting,
  type GroupingConfig,
  type InvocationConfig,
  type IsolationMode,
  isExplicitGroupingMode,
  isIsolationMode,
  isOutputFormat,
  isWorkerCount,
  type OutputFormat,
  type ParsedArgv,
  type ProfileConfig,
  type RunOptionsPatch,
  type TargetMode,
  toWorkerCount,
} from "../types/index.ts";
import { parseParamOverrides } from "./checkers.ts";
import { createLiveRenderer } from "./live-renderer.ts";

export async function loadConfigForCommand(cwd: string, configPath?: string): Promise<ChekrConfig> {
  try {
    return await loadConfig(cwd, configPath);
  } catch (error) {
    if (isChekrError(error)) throw error;
    throw configLoadError(configPath ?? "chekr.config.js", error);
  }
}

function requireInvocation(
  config: ChekrConfig,
  invocationName?: string,
): InvocationConfig | undefined {
  if (invocationName === undefined) return undefined;
  if (config.invocations === undefined || !Object.hasOwn(config.invocations, invocationName)) {
    throw unknownReferenceError("invocation", invocationName, "CLI");
  }
  return config.invocations[invocationName];
}

function profileFor(config: ChekrConfig, invocationName?: string): ProfileConfig | undefined {
  const invocation = requireInvocation(config, invocationName);
  if (invocation?.profile === undefined) return undefined;
  return config.profiles?.[invocation.profile];
}

function selectedTargetNames(
  config: ChekrConfig,
  invocationName: string | undefined,
  explicitCheckers: readonly string[] | undefined,
): readonly string[] {
  const invocation = requireInvocation(config, invocationName);
  const selectedRefs = new Set<string>(
    explicitCheckers ?? invocation?.checkers ?? Object.keys(config.checkers),
  );
  const names = new Set<string>();

  for (const [name, registration] of Object.entries(config.checkers)) {
    const matches =
      selectedRefs.has(name) || [...selectedRefs].some((ref) => ref.startsWith(`${name}/`));
    if (matches) {
      names.add(registration.target);
      for (const childCfg of Object.values(registration.children ?? {})) {
        if (childCfg.target !== undefined) names.add(childCfg.target);
      }
    }
  }
  for (const name of Object.keys(invocation?.targets ?? {})) names.add(name);
  return [...names];
}

function parseGrouping(value: string): GroupingConfig {
  if (value === "auto" || value === "none") return value;
  if (isExplicitGroupingMode(value)) return { by: value };
  throw usageError(
    `Invalid value for --group-by: "${value}"; expected auto, none, rule, fixStrategy, checker, or severity`,
  );
}

function parseFormat(value: string): OutputFormat {
  if (!isOutputFormat(value)) {
    throw usageError(`Invalid value for --format: "${value}"; expected agent or terminal`);
  }
  return value;
}

function parseConcurrencyFlag(value: string): ConcurrencySetting {
  if (value === "auto") return "auto";
  const parsed = Number(value);
  if (!isWorkerCount(parsed)) {
    throw usageError(
      `Invalid value for --concurrency: "${value}"; expected "auto" or a positive integer`,
    );
  }
  return toWorkerCount(parsed);
}

function parseIsolationFlag(value: string): IsolationMode {
  if (!isIsolationMode(value)) {
    throw usageError(
      `Invalid value for --isolation: "${value}"; expected worker, process, or inline`,
    );
  }
  return value;
}

export interface CreatedRunOptions {
  readonly options: RunOptionsPatch;
  readonly config: ChekrConfig;
  readonly format: OutputFormat;
  readonly bufferedStderr: readonly string[];
}

export async function createRunOptions(
  parsed: ParsedArgv,
  context: CliContext,
): Promise<CreatedRunOptions> {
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
  let timeoutMs: number | undefined;
  if (parsed.flags.timeout !== undefined) {
    const parsedTimeout = Number(parsed.flags.timeout);
    if (!Number.isFinite(parsedTimeout) || parsedTimeout <= 0) {
      throw usageError(
        `Invalid value for --timeout: "${parsed.flags.timeout}"; expected positive milliseconds`,
      );
    }
    timeoutMs = Math.round(parsedTimeout);
  }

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

  const assignments = parsed.flags.param ?? [];
  const params =
    assignments.length > 0 ? await parseParamOverrides(assignments, config, cwd) : undefined;

  let targetOverrides: Readonly<Record<string, TargetMode>> | undefined;
  if (parsed.flags.changed === true || parsed.flags.staged === true) {
    const mode: TargetMode = parsed.flags.changed === true ? "changed" : "staged";
    targetOverrides = Object.fromEntries(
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
        : resolvedFormat === "terminal" && context.isStderrTTY;

  const bufferedStderr: string[] = [];
  const writeStderr =
    context.writeStderr !== undefined
      ? (chunk: string) => context.writeStderr?.(chunk)
      : (chunk: string) => {
          bufferedStderr.push(chunk);
        };

  const live = createLiveRenderer({
    write: writeStderr,
    isTTY: context.isStderrTTY,
    enabled: progressEnabled,
  });

  const options: RunOptionsPatch = {
    cwd,
    includeSources: resolvedFormat === "terminal",
    debug: parsed.flags.debug === true || process.env["CHEKR_DEBUG"] === "1",
    ...(parsed.flags.config !== undefined ? { configPath: parsed.flags.config } : {}),
    ...(parsed.invocation !== undefined ? { invocation: parsed.invocation } : {}),
    ...(parsed.flags.checker !== undefined ? { checkers: parsed.flags.checker } : {}),
    ...(context.signal !== undefined ? { signal: context.signal } : {}),
    ...(params !== undefined ? { params } : {}),
    ...(parsed.flags["fail-fast"] === true ? { failFast: true } : {}),
    ...(grouping !== undefined ? { grouping } : {}),
    ...(formatOverride !== undefined ? { format: formatOverride } : {}),
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(isolation !== undefined ? { isolation } : {}),
    ...(parsed.flags["no-cache"] === true ? { cache: false } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(targetOverrides !== undefined ? { targets: targetOverrides } : {}),
    ...(progressEnabled
      ? {
          onProgress: (checker, update) => live.onProgress(checker, update),
          onEvent: (event) => live.onEvent(event),
        }
      : {}),
  };

  return { options, config, format: resolvedFormat, bufferedStderr };
}

export function resolveOutputFormat(
  config: ChekrConfig,
  invocationName: string | undefined,
  override: OutputFormat | undefined,
  isTTY = false,
): OutputFormat {
  return override ?? profileFor(config, invocationName)?.format ?? (isTTY ? "terminal" : "agent");
}
