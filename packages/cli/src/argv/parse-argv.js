import { commandRegistry, getOptionDefinition, isKnownOption } from "../cli/command-registry.js";

/**
 * Parse process.argv slice into command, flags, and positionals.
 * @param {string[]} rawArgv
 * @returns {{ command: string, flags: Record<string, string | boolean>, positionals: string[], help: boolean, version: boolean }}
 */
export function parseArgv(rawArgv) {
  const args = [...rawArgv];
  let command = "run";
  let commandExplicit = false;

  const commandNames = new Set(
    commandRegistry.flatMap((entry) => [entry.name, ...(entry.aliases ?? [])]),
  );
  if (args.length > 0 && commandNames.has(args[0])) {
    command = /** @type {string} */ (args.shift());
    commandExplicit = true;
  }

  /** @type {Record<string, string | boolean>} */
  const flags = {};
  /** @type {string[]} */
  const positionals = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === "--help" || arg === "-h") {
      flags.help = true;
      continue;
    }

    if (arg === "--version" || arg === "-v") {
      flags.version = true;
      continue;
    }

    if (arg.startsWith("--")) {
      const body = arg.slice(2);

      const optionName = body.split("=", 1)[0];
      if (!isKnownOption(optionName) && !optionName.includes(".")) {
        throw new Error(`Unknown option: --${optionName}`);
      }

      if (
        body === "help" ||
        body === "version" ||
        getOptionDefinition(optionName)?.type === "boolean"
      ) {
        flags[body] = true;
        continue;
      }

      const eq = body.indexOf("=");
      if (eq !== -1) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
        continue;
      }

      const value = args[i + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new Error(`Missing value for --${body}`);
      }

      flags[body] = value;
      i++;
      continue;
    }

    if (arg.startsWith("-")) {
      throw new Error(`Unknown short flag: ${arg}`);
    }

    positionals.push(arg);
  }

  return {
    command,
    flags,
    positionals,
    help: flags.help === true,
    version: flags.version === true,
    commandExplicit,
  };
}
