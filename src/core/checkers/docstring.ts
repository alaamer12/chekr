import { type DocstringText, toDocstringText } from "../../types/index.ts";

/**
 * Extract the leading JSDoc block comment from a JS or TS module source string.
 * Supports optional UTF-8 BOM, leading shebang (`#!...`), and whitespace before the docblock.
 */
export function extractModuleDocstring(source: string): DocstringText | undefined {
  if (typeof source !== "string" || source.length === 0) return undefined;

  let cursor = source.startsWith("\uFEFF") ? 1 : 0;
  if (source.startsWith("#!", cursor)) {
    const newline = source.indexOf("\n", cursor);
    if (newline === -1) return undefined;
    cursor = newline + 1;
  }

  while (cursor < source.length && /\s/.test(source[cursor] ?? "")) {
    cursor += 1;
  }

  if (!source.startsWith("/**", cursor) || source.startsWith("/***", cursor)) {
    return undefined;
  }

  const closeIndex = source.indexOf("*/", cursor + 3);
  if (closeIndex === -1) return undefined;

  const rawBody = source.slice(cursor + 3, closeIndex);
  const cleanedLines = rawBody
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^\s*\* ?/, "").trimEnd());

  while (cleanedLines.length > 0 && (cleanedLines[0] ?? "").trim() === "") {
    cleanedLines.shift();
  }
  while (cleanedLines.length > 0 && (cleanedLines.at(-1) ?? "").trim() === "") {
    cleanedLines.pop();
  }

  if (cleanedLines.length === 0) return undefined;

  const normalized: string[] = [];
  for (const line of cleanedLines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("@description ") || trimmed.startsWith("@summary ")) {
      normalized.push(trimmed.replace(/^@(?:description|summary)\s+/, ""));
    } else if (trimmed.startsWith("@")) {
      break;
    } else {
      normalized.push(line);
    }
  }

  while (normalized.length > 0 && (normalized.at(-1) ?? "").trim() === "") {
    normalized.pop();
  }

  return toDocstringText(normalized.join("\n").trim());
}
