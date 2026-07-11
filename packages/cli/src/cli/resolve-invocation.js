import { findCommand, findSubcommand } from "./command-registry.js";

export class CliInvocationError extends Error {}

/**
 * Resolve and validate parsed argv against the command hierarchy.
 * @param {{ command: string, commandExplicit: boolean, flags: Record<string, string | boolean>, positionals: string[] }} parsed
 */
export function resolveInvocation(parsed) {
  const selectedCommand = parsed.flags.details !== undefined ? "details" : parsed.command;
  let definition = findCommand(selectedCommand);
  if (!definition) {
    definition = findCommand("run");
    parsed.positionals.unshift(parsed.command);
  }

  const nestedName = selectedCommand === "step" ? parsed.positionals[0] : undefined;
  const subcommand = nestedName ? findSubcommand(definition, nestedName) : undefined;
  if (selectedCommand === "step" && !subcommand && !parsed.flags.help) {
    throw new CliInvocationError(`Unknown subcommand: ${nestedName ?? ""}`.trim());
  }

  const activeDefinition = subcommand ?? definition;
  const optionNames = new Set(
    (activeDefinition.options ?? []).map((opt) => (typeof opt === "string" ? opt : opt.name)),
  );
  for (const flag of Object.keys(parsed.flags)) {
    if (
      !["help", "version", "details"].includes(flag) &&
      !optionNames.has(flag) &&
      !flag.includes(".")
    ) {
      throw new CliInvocationError(`Unknown option: --${flag}`);
    }
  }

  const positionals = subcommand ? parsed.positionals.slice(1) : parsed.positionals;
  if (
    activeDefinition.positionals !== undefined &&
    positionals.length > activeDefinition.positionals
  ) {
    throw new CliInvocationError(
      `Unexpected argument: ${positionals[activeDefinition.positionals]}`,
    );
  }
  if (parsed.flags.changed === true && parsed.flags.staged === true) {
    throw new CliInvocationError("Options --changed and --staged cannot be used together");
  }
  for (const option of ["concurrency", "large-diff-threshold"]) {
    const value = parsed.flags[option];
    if (
      value !== undefined &&
      (typeof value !== "string" || !/^\d+$/.test(value) || Number(value) < 1)
    ) {
      throw new CliInvocationError(`Invalid value for --${option}: ${String(value)}`);
    }
  }

  return {
    command: definition,
    subcommand,
    definition: activeDefinition,
    flags: parsed.flags,
    positionals,
    handler: activeDefinition.handler,
  };
}
