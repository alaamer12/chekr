import {
  type CliCommand,
  isCliCommand,
  type ParsedArgv,
  type ParsedFlags,
} from "../types/index.ts";
import { usageError } from "./errors.ts";

const VALUE_OPTIONS: ReadonlySet<string> = new Set([
  "config",
  "path",
  "group-by",
  "format",
  "concurrency",
  "isolation",
  "timeout",
]);
const MULTI_OPTIONS: ReadonlySet<string> = new Set(["param", "checker"]);
const BOOLEAN_OPTIONS: ReadonlySet<string> = new Set([
  "changed",
  "staged",
  "fail-fast",
  "progress",
  "no-progress",
  "no-cache",
  "debug",
  "force",
  "ts",
]);
const GLOBAL_OPTIONS: ReadonlySet<string> = new Set(["help", "version"]);

function allowedOptions(command: CliCommand): ReadonlySet<string> {
  const allowed = new Set<string>(["config", "debug", ...GLOBAL_OPTIONS]);
  if (command === "run") {
    for (const option of [...VALUE_OPTIONS, ...MULTI_OPTIONS, ...BOOLEAN_OPTIONS]) {
      if (option !== "force" && option !== "ts") allowed.add(option);
    }
  }
  if (command === "init") {
    allowed.add("force");
    allowed.add("ts");
  }
  return allowed;
}

function optionType(name: string): "value" | "multi" | "boolean" | undefined {
  if (VALUE_OPTIONS.has(name)) return "value";
  if (MULTI_OPTIONS.has(name)) return "multi";
  if (BOOLEAN_OPTIONS.has(name) || GLOBAL_OPTIONS.has(name)) return "boolean";
  return undefined;
}

export function parseArgv(rawArgv: readonly string[]): ParsedArgv {
  const args = [...rawArgv];
  let command: CliCommand = "run";
  let commandExplicit = false;

  if (args.length > 0 && isCliCommand(args[0])) {
    command = args.shift() as CliCommand;
    commandExplicit = true;
  }

  const allowed = allowedOptions(command);
  const flags: Record<string, string | boolean | string[]> = {};
  const positionals: string[] = [];
  let parseOptions = true;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === undefined) break;

    if (parseOptions && argument === "--") {
      parseOptions = false;
      continue;
    }

    if (parseOptions && (argument === "-h" || argument === "-v")) {
      const name = argument === "-h" ? "help" : "version";
      if (flags[name] !== undefined) throw usageError(`Duplicate option: --${name}`);
      flags[name] = true;
      continue;
    }

    if (parseOptions && argument.startsWith("--")) {
      const body = argument.slice(2);
      const equalsIndex = body.indexOf("=");
      const name = equalsIndex === -1 ? body : body.slice(0, equalsIndex);
      const inlineValue = equalsIndex === -1 ? undefined : body.slice(equalsIndex + 1);
      const type = optionType(name);

      if (!allowed.has(name) || type === undefined) {
        throw usageError(`Unknown option for ${command}: --${name}`);
      }
      if (type === "boolean") {
        if (inlineValue !== undefined) {
          throw usageError(`Option --${name} does not take a value`);
        }
        if (flags[name] !== undefined) throw usageError(`Duplicate option: --${name}`);
        flags[name] = true;
        continue;
      }

      let value = inlineValue;
      if (value === undefined) {
        value = args[index + 1];
        if (value === undefined || (value.startsWith("-") && value !== "-")) {
          throw usageError(`Missing value for --${name}`);
        }
        index += 1;
      }
      if (value === "") throw usageError(`Missing value for --${name}`);

      if (type === "multi") {
        const list = (flags[name] as string[] | undefined) ?? [];
        list.push(value);
        flags[name] = list;
      } else {
        if (flags[name] !== undefined) throw usageError(`Duplicate option: --${name}`);
        flags[name] = value;
      }
      continue;
    }

    if (parseOptions && argument.startsWith("-")) {
      throw usageError(`Unknown short flag: ${argument}`);
    }
    positionals.push(argument);
  }

  const maximumPositionals = command === "run" ? 1 : 0;
  if (positionals.length > maximumPositionals) {
    throw usageError(`Unexpected argument: ${positionals[maximumPositionals] ?? ""}`);
  }
  if (flags["changed"] === true && flags["staged"] === true) {
    throw usageError("Options --changed and --staged cannot be used together");
  }
  if (flags["progress"] === true && flags["no-progress"] === true) {
    throw usageError("Options --progress and --no-progress cannot be used together");
  }

  const typedFlags = flags as unknown as ParsedFlags;
  const invocation = command === "run" ? positionals[0] : undefined;

  return {
    command,
    commandExplicit,
    flags: typedFlags,
    ...(invocation !== undefined ? { invocation } : {}),
    help: typedFlags.help === true,
    version: typedFlags.version === true,
  };
}
