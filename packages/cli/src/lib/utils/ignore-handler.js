import { parse } from "@babel/parser";

/**
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Check if a line contains code beyond just the directive comment.
 *
 * @param {string} line - The trimmed line to check
 * @param {string} startMarker - Full start directive marker
 * @param {string} endMarker - Full end directive marker
 * @returns {boolean} True if line has code beyond the directive
 */
function hasCodeBeyondDirective(line, startMarker, endMarker) {
  const markers = [startMarker, endMarker].map(escapeRegex).join("|");
  const cleaned = line
    .replace(new RegExp(`\\{\\s*\\/\\*\\s*-*\\s*(${markers})\\s*-*.*?\\*\\/\\s*\\}`, "g"), "")
    .replace(
      new RegExp(`(?<!\\{)\\s*\\/\\*\\s*-*\\s*(${markers})\\s*-*.*?\\*\\/\\s*(?!\\})`, "g"),
      "",
    )
    .replace(new RegExp(`\\/\\/\\s*-*\\s*(${markers})\\s*-*.*$`, "g"), "")
    .trim();

  return cleaned.length > 0;
}

function parseSelectors(value, diagnostics = []) {
  const selectors = [];
  const seen = new Set();
  const rawValue = value.trim();
  if (!rawValue) {
    diagnostics.push({
      code: "CHEKR002",
      message: "Missing ignore target; use `all` to ignore every step.",
    });
    return selectors;
  }
  if (/[;|]/.test(rawValue)) {
    diagnostics.push({
      code: "CHEKR005",
      message: "Unsupported ignore target separator; use commas.",
    });
  }
  if (!rawValue.includes(",") && /\s/.test(rawValue)) {
    diagnostics.push({
      code: "CHEKR005",
      message: "Ambiguous ignore syntax; separate multiple targets with commas.",
    });
  }
  for (const token of value.split(/[\s,]+/).filter(Boolean)) {
    const normalized = token.trim();
    let selector;
    if (normalized.toLowerCase() === "all") {
      selector = "all";
    } else if (/^[1-9]\d*$/.test(normalized)) {
      selector = { kind: "step", value: Number(normalized) };
    } else if (/^[a-z][a-z0-9._:/-]*$/.test(normalized)) {
      selector = { kind: "id", value: normalized };
    }
    if (selector) {
      const key = typeof selector === "string" ? selector : `${selector.kind}:${selector.value}`;
      if (!seen.has(key)) {
        seen.add(key);
        selectors.push(selector);
      }
    } else {
      diagnostics.push({
        code: /^\d/.test(normalized) ? "CHEKR004" : "CHEKR005",
        message: `Invalid ignore target "${normalized}".`,
        rawText: normalized,
      });
    }
  }
  return selectors;
}

function commentHasCode(source, comment) {
  const lineStart = source.lastIndexOf("\n", comment.start) + 1;
  const lineEndIndex = source.indexOf("\n", comment.end);
  const lineEnd = lineEndIndex === -1 ? source.length : lineEndIndex;
  const before = source.slice(lineStart, comment.start).trim();
  const after = source.slice(comment.end, lineEnd).trim();
  return before.length > 0 || after.length > 0;
}

function legacyDiagnostic(line, column, marker, rawText, replacement = `${marker} all`) {
  return {
    line,
    column,
    code: "CHEKR001",
    rawText,
    suggestedReplacement: `// ${replacement}`,
    message: `Block comment ignore directives are deprecated; use // ${replacement} instead.`,
  };
}

/**
 * Parse typed inline directives and legacy blocks from JavaScript/JSX source.
 * Parsing fails closed: malformed source produces no suppression metadata.
 *
 * @param {string|string[]} source
 * @param {{ marker?: string }} [options]
 * @returns {{ directives: Array, ignoredLines: Set<number>, diagnostics: Array, parseError?: Error }}
 */
export function parseIgnoreDirectives(source, { marker = "@chekr-ignore" } = {}) {
  const text = Array.isArray(source) ? source.join("\n") : source;
  const result = { directives: [], ignoredLines: new Set(), diagnostics: [] };
  let ast;
  try {
    ast = parse(text, {
      sourceType: "unambiguous",
      allowReturnOutsideFunction: true,
      plugins: ["jsx", "typescript"],
      tokens: true,
      ranges: true,
      attachComment: true,
      errorRecovery: true,
    });
  } catch (error) {
    return { ...result, parseError: error };
  }

  const legacyLines = new Map();
  for (const comment of ast.comments ?? []) {
    const raw = comment.value.trim();
    const line = comment.loc.start.line;
    const inline = commentHasCode(text, comment);
    const typed = raw.match(new RegExp(`^[-\\s]*${escapeRegex(marker)}(?:\\s+(.*?))?\\s*$`));
    const legacy = raw.match(new RegExp(`^[-\\s]*${escapeRegex(marker)}-(start|end)\\s*$`));
    if (typed && !legacy) {
      const directiveDiagnostics = [];
      const selectors = parseSelectors(typed[1] ?? "", directiveDiagnostics);
      result.diagnostics.push(
        ...directiveDiagnostics.map((diagnostic) => ({ ...diagnostic, line })),
      );
      if (comment.type === "CommentBlock") {
        result.diagnostics.push(legacyDiagnostic(line, comment.loc.start.column + 1, marker, raw));
      }
      result.directives.push({
        id: `${line}:${comment.start}`,
        sourceType: comment.type === "CommentBlock" ? "block" : "inline",
        deprecated: comment.type === "CommentBlock",
        line,
        column: comment.loc.start.column + 1,
        selectors,
        inline,
        rawText: raw,
      });
    }
    if (comment.type === "CommentBlock" && !typed && !legacy) {
      const linePattern = new RegExp(`^[-\\s]*${escapeRegex(marker)}(?:\\s+(.*?))?\\s*$`);
      for (const [offset, blockLine] of raw.split("\n").entries()) {
        const blockTyped = blockLine
          .trim()
          .replace(/^\*\s*/, "")
          .match(linePattern);
        if (!blockTyped) continue;
        const directiveDiagnostics = [];
        const selectors = parseSelectors(blockTyped[1] ?? "", directiveDiagnostics);
        const directiveLine = line + offset;
        result.diagnostics.push(
          ...directiveDiagnostics.map((diagnostic) => ({ ...diagnostic, line: directiveLine })),
          legacyDiagnostic(directiveLine, comment.loc.start.column + 1, marker, blockLine.trim()),
        );
        result.directives.push({
          id: `${directiveLine}:${comment.start}:${offset}`,
          sourceType: "block",
          deprecated: true,
          line: directiveLine,
          column: comment.loc.start.column + 1,
          selectors,
          inline,
          rawText: blockLine.trim(),
        });
      }
    }
    if (legacy?.[1] === "start") {
      if (inline) result.ignoredLines.add(line);
      legacyLines.set(line, (legacyLines.get(line) ?? 0) + 1);
      result.directives.push({
        id: `${line}:${comment.start}`,
        sourceType: comment.type === "CommentBlock" ? "block" : "inline",
        deprecated: true,
        line,
        column: comment.loc.start.column + 1,
        selectors: [],
        legacy: "start",
        inline,
        rawText: raw,
      });
      result.diagnostics.push(legacyDiagnostic(line, comment.loc.start.column + 1, marker, raw));
    }
    if (legacy?.[1] === "end") {
      if (inline) result.ignoredLines.add(line);
      legacyLines.set(line, (legacyLines.get(line) ?? 0) - 1);
      result.directives.push({
        id: `${line}:${comment.start}`,
        sourceType: comment.type === "CommentBlock" ? "block" : "inline",
        deprecated: true,
        line,
        column: comment.loc.start.column + 1,
        selectors: [],
        legacy: "end",
        inline,
        rawText: raw,
      });
      result.diagnostics.push(legacyDiagnostic(line, comment.loc.start.column + 1, marker, raw));
    }
  }
  let depth = 0;
  const lineCount = text.split("\n").length;
  for (let line = 1; line <= lineCount; line++) {
    depth += legacyLines.get(line) ?? 0;
    if (depth > 0 && !legacyLines.has(line)) {
      result.ignoredLines.add(line);
    }
  }
  return result;
}

export function matchesIgnoreSelector(selector, { checkId, step } = {}) {
  if (selector === "all") return true;
  if (selector?.kind === "id") return selector.value === checkId;
  return selector?.kind === "step" && selector.value === step;
}

export function isLineIgnored(result, line, context) {
  if (result.ignoredLines.has(line)) return true;
  return result.directives.some(
    (directive) =>
      directive.inline &&
      directive.line === line &&
      directive.selectors.some((selector) => matchesIgnoreSelector(selector, context)),
  );
}

/**
 * Build a Set of suppressed line numbers from ignore blocks.
 *
 * @param {string[]} lines - Source file split by '\n'
 * @param {{ marker?: string }} [options]
 * @returns {Set<number>} 1-indexed line numbers that are suppressed
 */
export function buildIgnoredLines(lines, { marker = "@chekr-ignore" } = {}) {
  const parsed = parseIgnoreDirectives(lines, { marker });
  if (!parsed.parseError && !parsed.directives.some((directive) => directive.legacy)) {
    return parsed.ignoredLines;
  }

  const startMarker = `${marker}-start`;
  const endMarker = `${marker}-end`;
  const ignored = new Set();
  let inBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const lineNum = i + 1;
    const hasStart = trimmed.includes(startMarker);
    const hasEnd = trimmed.includes(endMarker);
    if (hasStart) {
      if (hasCodeBeyondDirective(trimmed, startMarker, endMarker)) ignored.add(lineNum);
      inBlock = !hasEnd;
    } else if (hasEnd) {
      if (inBlock && hasCodeBeyondDirective(trimmed, startMarker, endMarker)) ignored.add(lineNum);
      inBlock = false;
    } else if (inBlock) {
      ignored.add(lineNum);
    }
  }
  return ignored;
}
