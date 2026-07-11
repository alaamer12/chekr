export function renderHelp(version, command, parentName) {
  if (!command) {
    return `chekr v${version} — project rule runner\n\nUsage:\n  chekr [command] [options] [path]`;
  }

  const qualifiedName = parentName ? `${parentName} ${command.name}` : command.name;
  const positional = command.positionals ? " [arguments]" : "";
  const options = (command.options ?? []).map((option) => `  --${option}`).join("\n");
  return `${command.description}\n\nUsage:\n  chekr ${qualifiedName}${positional} [options]\n\nOptions:\n${options}\n  -h, --help\n`;
}

export function renderGlobalHelp(version, commands) {
  const commandLines = commands.map((command) => {
    const aliases = command.aliases?.length ? ` (alias: ${command.aliases.join(", ")})` : "";
    return `  ${command.name.padEnd(10)} ${command.description}${aliases}`;
  });
  return `chekr v${version} — project rule runner\n\nUsage:\n  chekr [command] [options] [path]\n\nCommands:\n${commandLines.join("\n")}\n  step list  List all steps with details\n\nOptions:\n  --no-cache             Disable result caching\n  -h, --help             Show help\n  -v, --version          Show version\n`;
}