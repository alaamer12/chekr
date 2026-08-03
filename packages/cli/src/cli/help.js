import { column } from "../lib/core/reporter/terminal-layout.js";

export function renderHelp(version, command, parentName) {
  if (!command) {
    return `chekr v${version} — project rule runner\n\nUsage:\n  chekr [command] [options] [path]`;
  }

  const qualifiedName = parentName ? `${parentName} ${command.name}` : command.name;
  const positional = command.positionals ? " [arguments]" : "";
  const aliases = command.aliases?.length ? `\nAliases: ${command.aliases.join(", ")}` : "";

  const optionsList = (command.options ?? [])
    .map((opt) => {
      const name = typeof opt === "string" ? opt : opt.name;
      const desc = typeof opt === "string" ? "" : opt.description ? `  ${opt.description}` : "";
      return `  --${column(name, 20)}${desc}`;
    })
    .join("\n");

  return `${command.description}${aliases}\n\nUsage:\n  chekr ${qualifiedName}${positional} [options]\n\nOptions:\n${optionsList}\n  --help, -h           Show help\n`;
}

export function renderGlobalHelp(version, commands) {
  const commandLines = commands.map((command) => {
    const aliases = command.aliases?.length ? ` (${command.aliases.join(", ")})` : "";
    const subcommands = command.subcommands?.length
      ? `\n${command.subcommands.map((s) => `    ${column(`${command.name} ${s.name}`, 16)} ${s.description}`).join("\n")}`
      : "";
    return `  ${column(command.name, 12)} ${command.description}${aliases}${subcommands}`;
  });

  return `chekr v${version} — project rule runner

Usage:
  chekr [command] [options] [path]

Commands:
${commandLines.join("\n")}

Options:
  --no-cache             Disable result caching
  --cgc                  Enable Code Graph Context (experimental)
  --no-cgc               Disable Code Graph Context
  --version, -v          Show version
  --help, -h             Show help
`;
}
