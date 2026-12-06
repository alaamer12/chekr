import { loadAllCheckerEntries } from "../cli/checkers.js";
import { loadConfigForCommand } from "../cli/run-options.js";
import { singleLine } from "../cli/text.js";

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function formatParameter(name, definition) {
  const description = definition.description ? ` — ${singleLine(definition.description)}` : "";
  const defaultValue = Object.hasOwn(definition, "default")
    ? `; default: ${JSON.stringify(definition.default)}`
    : "";
  return `    ${singleLine(name)} (${definition.type})${description}${defaultValue}`;
}

export async function listCommand(parsed, context) {
  const config = await loadConfigForCommand(context.cwd, parsed.flags.config);
  const checkers = await loadAllCheckerEntries(config, context.cwd);

  if (checkers.length === 0) {
    return { exitCode: 0, stdout: "No checkers registered.\n", stderr: "" };
  }

  const lines = [`Checkers (${checkers.length}):`];
  for (const checker of checkers) {
    lines.push(
      `${singleLine(checker.name)} — ${singleLine(checker.definition.description)}`,
      `  module: ${singleLine(checker.registration.module)}`,
      `  target: ${singleLine(checker.registration.target)}`,
    );

    const parameters = Object.entries(checker.definition.parameters ?? {}).sort(([left], [right]) =>
      compareText(left, right),
    );
    if (parameters.length === 0) {
      lines.push("  parameters: none");
    } else {
      lines.push("  parameters:");
      for (const [name, definition] of parameters) {
        lines.push(formatParameter(name, definition));
      }
    }
  }

  return { exitCode: 0, stdout: `${lines.join("\n")}\n`, stderr: "" };
}
