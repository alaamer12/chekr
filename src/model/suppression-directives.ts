import {
  type Diagnostic,
  type LineNumber,
  type MessageText,
  type RelativePosixPath,
  toColumnNumber,
  toLineNumber,
  toRelativePosixPath,
} from "../types/index.ts";
import { assertNonEmptyString, canonicalStringify, compareStrings } from "./internal.ts";

interface ExtractedComment {
  readonly value: string;
  readonly line: number;
  readonly column: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function canStartRegex(source: string, index: number): boolean {
  let previous = index - 1;
  while (previous >= 0 && /\s/.test(source[previous] ?? "")) previous -= 1;
  if (previous < 0) return true;
  if ("([{:;,=!?&|+-*%^~<>".includes(source[previous] ?? "")) return true;
  let wordStart = previous;
  while (wordStart >= 0 && /[A-Za-z0-9_$]/.test(source[wordStart] ?? "")) wordStart -= 1;
  const word = source.slice(wordStart + 1, previous + 1);
  return [
    "return",
    "throw",
    "case",
    "delete",
    "void",
    "typeof",
    "instanceof",
    "in",
    "of",
    "yield",
    "await",
  ].includes(word);
}

function extractComments(source: string): readonly ExtractedComment[] {
  const comments: ExtractedComment[] = [];
  let line = 1;
  let column = 1;
  let quote: string | null = null;
  let escaped = false;

  const advance = (character: string): void => {
    if (character === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index] ?? "";
    const next = source[index + 1] ?? "";

    if (quote !== null) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      advance(character);
      continue;
    }

    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      advance(character);
      continue;
    }

    if (character === "/" && next === "*") {
      const startLine = line;
      const startColumn = column;
      const valueStart = index + 2;
      index += 2;
      column += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        advance(source[index] ?? "");
        index += 1;
      }
      comments.push({
        value: source.slice(valueStart, index),
        line: startLine,
        column: startColumn,
      });
      if (index < source.length) {
        index += 1;
        column += 2;
      }
      continue;
    }

    if (character === "/" && next === "/") {
      const end = source.indexOf("\n", index + 2);
      const commentEnd = end === -1 ? source.length : end;
      comments.push({ value: source.slice(index + 2, commentEnd), line, column });
      column += commentEnd - index;
      index = commentEnd - 1;
      continue;
    }

    if (character === "/" && canStartRegex(source, index)) {
      index += 1;
      column += 1;
      let inCharacterClass = false;
      while (index < source.length && source[index] !== "\n") {
        const regexCharacter = source[index] ?? "";
        if (regexCharacter === "\\") {
          index += 1;
          column += 2;
          continue;
        }
        if (regexCharacter === "[") inCharacterClass = true;
        else if (regexCharacter === "]") inCharacterClass = false;
        else if (regexCharacter === "/" && !inCharacterClass) break;
        index += 1;
        column += 1;
      }
      if (source[index] === "/") {
        advance("/");
        continue;
      }
      if (source[index] === "\n") {
        advance("\n");
        continue;
      }
      break;
    }

    advance(character);
  }
  return comments;
}

function suppressionDiagnostic(
  code: string,
  message: string,
  fixMessage: string,
  comment: ExtractedComment,
  file: RelativePosixPath,
  rawText: string,
): Diagnostic {
  return {
    code: code as MessageText,
    origin: "external",
    severity: "warning",
    category: "suppression",
    message: message as MessageText,
    externalMessage: message,
    fixMessage,
    file,
    line: toLineNumber(comment.line),
    metadata: { column: toColumnNumber(comment.column), rawText },
  };
}

function parseComment(
  comment: ExtractedComment,
  file: RelativePosixPath,
  marker: string,
  selectorsByLine: Map<LineNumber, Set<string>>,
  diagnostics: Diagnostic[],
): void {
  const rawText = comment.value.trim();
  const markerPattern = escapeRegExp(marker);
  const legacy = rawText.match(new RegExp(`^${markerPattern}-(start|end)(?=\\s|$)`));
  if (legacy !== null) {
    diagnostics.push(
      suppressionDiagnostic(
        "SUP-105",
        `Legacy ignore block marker "${marker}-${legacy[1] ?? ""}" is unsupported.`,
        `Replace with a same-line \`${marker} <selector>\` comment on the specific line.`,
        comment,
        file,
        rawText,
      ),
    );
    return;
  }

  const typed = rawText.match(new RegExp(`^${markerPattern}(?=\\s|$)([\\s\\S]*)$`));
  if (typed === null) return;
  const rawSelectors = (typed[1] ?? "").trim();
  if (rawSelectors.length === 0) {
    diagnostics.push(
      suppressionDiagnostic(
        "SUP-101",
        `Missing ignore selector after "${marker}".`,
        `Specify "all", a checker name (e.g. \`parent/child\`), or an explicit \`issueId\`.`,
        comment,
        file,
        rawText,
      ),
    );
    return;
  }

  if (!rawSelectors.includes(",") && /\s/.test(rawSelectors)) {
    diagnostics.push(
      suppressionDiagnostic(
        "SUP-103",
        "Ambiguous whitespace-separated ignore selectors.",
        `Separate multiple targets with commas (e.g. \`${marker} rule-a, rule-b\`).`,
        comment,
        file,
        rawText,
      ),
    );
  }
  if (/[;|]/.test(rawSelectors)) {
    diagnostics.push(
      suppressionDiagnostic(
        "SUP-104",
        "Unsupported ignore selector separator.",
        "Use commas to separate multiple ignore selectors.",
        comment,
        file,
        rawText,
      ),
    );
  }
  if (/,\s*(?:,|$)/.test(rawSelectors)) {
    diagnostics.push(
      suppressionDiagnostic(
        "SUP-102",
        "Ignore selector list contains an empty target.",
        "Remove trailing or repeated commas from the ignore directive.",
        comment,
        file,
        rawText,
      ),
    );
  }

  const lineNum = toLineNumber(comment.line);
  const selectors = selectorsByLine.get(lineNum) ?? new Set<string>();
  for (const token of rawSelectors.split(/[\s,]+/).filter(Boolean)) {
    if (/[;|]/.test(token)) {
      diagnostics.push(
        suppressionDiagnostic(
          "SUP-102",
          `Invalid ignore selector "${token}".`,
          "Use valid comma-separated checker names, issue IDs, or `all`.",
          comment,
          file,
          rawText,
        ),
      );
      continue;
    }
    selectors.add(token);
  }
  if (selectors.has("all")) {
    selectors.clear();
    selectors.add("all");
  }
  selectorsByLine.set(lineNum, selectors);
}

export interface ParsedSuppressionResult {
  readonly directivesByLine: ReadonlyMap<LineNumber, readonly string[]>;
  readonly diagnostics: readonly Diagnostic[];
}

export function parseSuppressionDirectives(
  source: string,
  file: string,
  marker = "@chekr-ignore",
): ParsedSuppressionResult {
  assertNonEmptyString(marker, "ignoreMarker");
  const normalizedFile = toRelativePosixPath(file, "file");
  const selectorsByLine = new Map<LineNumber, Set<string>>();
  const diagnostics: Diagnostic[] = [];
  for (const comment of extractComments(source)) {
    parseComment(comment, normalizedFile, marker, selectorsByLine, diagnostics);
  }

  const directivesByLine = new Map<LineNumber, readonly string[]>();
  for (const [line, selectors] of selectorsByLine) {
    directivesByLine.set(line, [...selectors].sort(compareStrings));
  }
  const uniqueDiagnostics = new Map<string, Diagnostic>();
  for (const entry of diagnostics) {
    uniqueDiagnostics.set(canonicalStringify(entry), entry);
  }
  return {
    directivesByLine,
    diagnostics: [...uniqueDiagnostics.values()].sort(
      (left, right) =>
        (left.line ?? 0) - (right.line ?? 0) ||
        compareStrings(left.code ?? "", right.code ?? "") ||
        compareStrings(left.message, right.message),
    ),
  };
}
