// biome-ignore lint/suspicious/noControlCharactersInRegex: CLI output must strip terminal control characters.
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/g;

export function singleLine(value: unknown): string {
  return String(value).replace(CONTROL_CHARACTERS, " ").replace(/\s+/g, " ").trim();
}
