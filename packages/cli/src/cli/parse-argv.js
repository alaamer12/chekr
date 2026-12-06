import { UsageError } from "./errors.js";

const COMMANDS = new Set(["run", "list", "validate", "init"]);
const VALUE_OPTIONS = new Set(["config", "path", "group-by", "format"]);
const BOOLEAN_OPTIONS = new Set(["changed", "staged", "fail-fast", "progress", "force"]);
const GLOBAL_OPTIONS = new Set(["help", "version"]);

function allowedOptions(command) {
  const allowed = new Set(["config", ...GLOBAL_OPTIONS]);
  if (command === "run") {
    for (const option of [...VALUE_OPTIONS, ...BOOLEAN_OPTIONS, "param"]) allowed.add(option);
  }
  if (command === "init") allowed.add("force");
  return allowed;
}

function optionType(name) {
  if (VALUE_OPTIONS.has(name)) return "value";
  if (BOOLEAN_OPTIONS.has(name) || GLOBAL_OPTIONS.has(name)) return "boolean";
  if (name === "param") return "multi";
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
      if (flags[name] !== undefined) throw new UsageError(`Duplicate option: --${name}`);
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
        throw new UsageError(`Unknown option for ${command}: --${name}`);
      }
      if (type === "boolean") {
        if (inlineValue !== undefined) {
          throw new UsageError(`Option --${name} does not take a value`);
        }
        if (flags[name] !== undefined) throw new UsageError(`Duplicate option: --${name}`);
        flags[name] = true;
        continue;
      }

      let value = inlineValue;
      if (value === undefined) {
        value = args[index + 1];
        if (value === undefined || (value.startsWith("-") && value !== "-")) {
          throw new UsageError(`Missing value for --${name}`);
        }
        index += 1;
      }
      if (value === "") throw new UsageError(`Missing value for --${name}`);

      if (type === "multi") {
        if (flags[name] === undefined) flags[name] = [];
        flags[name].push(value);
      } else {
        if (flags[name] !== undefined) throw new UsageError(`Duplicate option: --${name}`);
        flags[name] = value;
      }
      continue;
    }

    if (parseOptions && argument.startsWith("-")) {
      throw new UsageError(`Unknown short flag: ${argument}`);
    }
    positionals.push(argument);
  }

  const maximumPositionals = command === "run" ? 1 : 0;
  if (positionals.length > maximumPositionals) {
    throw new UsageError(`Unexpected argument: ${positionals[maximumPositionals]}`);
  }
  if (flags.changed === true && flags.staged === true) {
    throw new UsageError("Options --changed and --staged cannot be used together");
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
