import { usageError } from "./errors.js";

const COMMANDS = new Set(["run", "list", "validate", "init"]);
const VALUE_OPTIONS = new Set([
  "config",
  "path",
  "group-by",
  "format",
  "concurrency",
  "isolation",
]);
const MULTI_OPTIONS = new Set(["param", "checker"]);
const BOOLEAN_OPTIONS = new Set([
  "changed",
  "staged",
  "fail-fast",
  "progress",
  "no-progress",
  "debug",
  "force",
  "ts",
]);
const GLOBAL_OPTIONS = new Set(["help", "version"]);

function allowedOptions(command) {
  const allowed = new Set(["config", "debug", ...GLOBAL_OPTIONS]);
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

function optionType(name) {
  if (VALUE_OPTIONS.has(name)) return "value";
  if (MULTI_OPTIONS.has(name)) return "multi";
  if (BOOLEAN_OPTIONS.has(name) || GLOBAL_OPTIONS.has(name)) return "boolean";
  return undefined;
}

export function parseArgv(rawArgv) {
  const args = [...rawArgv];
  let command = "run";
  let commandExplicit = false;

  if (args.length > 0 && COMMANDS.has(args[0])) {
    command = args.shift();
    commandExplicit = true;
  }

  const allowed = allowedOptions(command);
  const flags = {};
  const positionals = [];
  let parseOptions = true;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];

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
        if (flags[name] === undefined) flags[name] = [];
        flags[name].push(value);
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
    throw usageError(`Unexpected argument: ${positionals[maximumPositionals]}`);
  }
  if (flags.changed === true && flags.staged === true) {
    throw usageError("Options --changed and --staged cannot be used together");
  }
  if (flags.progress === true && flags["no-progress"] === true) {
    throw usageError("Options --progress and --no-progress cannot be used together");
  }

  return {
    command,
    commandExplicit,
    flags,
    invocation: command === "run" ? positionals[0] : undefined,
    help: flags.help === true,
    version: flags.version === true,
  };
}
