const ESCAPE = "\\x1B";
const ANSI_ESCAPE_PATTERN = new RegExp(
  `${ESCAPE}\\][^\\x07${ESCAPE}]*(?:\\x07|${ESCAPE}\\\\)|${ESCAPE}\\[[0-?]*[ -/]*[@-~]|\\x9B[0-?]*[ -/]*[@-~]`,
  "g",
);
// biome-ignore lint/suspicious/noControlCharactersInRegex: Terminal sanitization requires control-character ranges.
const CONTROL_CHARACTER_PATTERN = /[\x00-\x08\x0B-\x1F\x7F-\x9F]/g;

const STATUS_STYLES = {
  passed: "1;32",
  failed: "1;31",
  cancelled: "1;33",
};

const SEVERITY_STYLES = {
  info: "1;36",
  warning: "1;33",
  error: "1;31",
};

function cleanText(value) {
  return String(value)
    .replace(ANSI_ESCAPE_PATTERN, "")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_CHARACTER_PATTERN, "");
}

function inlineText(value) {
  return cleanText(value)
    .replace(/[\t\n]+/g, " ")
    .trim();
}

function paint(text, style, color) {
  return color ? `\u001B[${style}m${text}\u001B[0m` : text;
}

function formatCount(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function compareText(left, right) {
  const normalizedLeft = left ?? "";
  const normalizedRight = right ?? "";
  if (normalizedLeft < normalizedRight) return -1;
  if (normalizedLeft > normalizedRight) return 1;
  return 0;
}

function compareNumber(left, right) {
  if (left === right) return 0;
  if (left === undefined) return 1;
  if (right === undefined) return -1;
  return left - right;
}

function compareOccurrences(left, right) {
  return (
    compareText(left.file, right.file) ||
    compareNumber(left.line, right.line) ||
    compareNumber(left.column, right.column) ||
    compareNumber(left.endLine, right.endLine) ||
    compareNumber(left.endColumn, right.endColumn) ||
    compareText(left.role, right.role) ||
    compareText(left.functionName, right.functionName) ||
    compareText(left.snippet, right.snippet)
  );
}

function formatOccurrenceLocation(occurrence) {
  const parts = [inlineText(occurrence.file)];
  if (occurrence.line !== undefined) {
    parts.push(String(occurrence.line));
  } else if (
    occurrence.column !== undefined ||
    occurrence.endLine !== undefined ||
    occurrence.endColumn !== undefined
  ) {
    parts.push("");
  }
  if (occurrence.column !== undefined) parts.push(String(occurrence.column));

  let location = parts.join(":");
  if (occurrence.endLine !== undefined) {
    if (occurrence.endLine === occurrence.line && occurrence.endColumn !== undefined) {
      location += `-${occurrence.endColumn}`;
    } else {
      location += `-${occurrence.endLine}`;
      if (occurrence.endColumn !== undefined) location += `:${occurrence.endColumn}`;
    }
  } else if (
    occurrence.endColumn !== undefined &&
    occurrence.line !== undefined &&
    occurrence.column !== undefined
  ) {
    location += `-${occurrence.endColumn}`;
  }
  return location;
}

function renderOccurrence(occurrence, color, includeSnippet) {
  const lines = [`  ${paint(formatOccurrenceLocation(occurrence), "36", color)}`];
  const qualifiers = [];
  if (occurrence.role) qualifiers.push(inlineText(occurrence.role));
  if (occurrence.functionName) {
    qualifiers.push(`function ${inlineText(occurrence.functionName)}`);
  }
  if (qualifiers.length > 0) lines[0] += ` (${qualifiers.join(", ")})`;

  if (includeSnippet && occurrence.snippet) {
    const snippetLines = cleanText(occurrence.snippet).split("\n");
    while (snippetLines.length > 0 && snippetLines.at(-1).trim() === "") {
      snippetLines.pop();
    }
    for (const snippetLine of snippetLines) {
      lines.push(`    ${snippetLine.replace(/\s+$/, "")}`);
    }
  }
  return lines;
}

function uniqueValues(issues, selector) {
  return [...new Set(issues.map(selector))];
}

function commonValue(issues, selector) {
  const values = uniqueValues(issues, selector);
  return values.length === 1 ? values[0] : undefined;
}

function joinValues(values) {
  return values.map(inlineText).join(", ");
}

function describeGroup(group, issues) {
  const rules = uniqueValues(issues, (issue) => issue.rule);
  const checkers = uniqueValues(issues, (issue) => issue.checker);
  const strategies = uniqueValues(issues, (issue) => issue.fixStrategy).filter(Boolean);

  if (group.kind === "checker") return { label: joinValues(checkers) };
  if (group.kind === "rule") return { label: joinValues(rules) };
  if (group.kind === "fixStrategy") {
    return {
      label: strategies.length > 0 ? joinValues(strategies) : "No fix strategy",
      fixInHeading: true,
    };
  }
  if (group.kind === "severity") {
    return { label: rules.length === 1 ? inlineText(rules[0]) : "Findings" };
  }

  const rule = commonValue(issues, (issue) => issue.rule);
  if (rule !== undefined) return { label: inlineText(rule) };
  const checker = commonValue(issues, (issue) => issue.checker);
  if (checker !== undefined) return { label: inlineText(checker) };
  if (strategies.length === 1) {
    return { label: inlineText(strategies[0]), fixInHeading: true };
  }
  return { label: "Issue group" };
}

function renderIssueGroup(group, issues, color) {
  if (issues.length === 0) return [];

  const occurrenceCount = issues.reduce((total, issue) => total + issue.occurrences.length, 0);
  const severities = uniqueValues(issues, (issue) => issue.severity);
  const severity = severities.length === 1 ? inlineText(severities[0]).toUpperCase() : "MIXED";
  const severityStyle = severities.length === 1 ? SEVERITY_STYLES[severities[0]] : "1";
  const { label, fixInHeading = false } = describeGroup(group, issues);
  const counts = `${formatCount(issues.length, "issue")}, ${formatCount(occurrenceCount, "occurrence")}`;
  const lines = [`${paint(severity, severityStyle, color)}  ${label} (${counts})`];
  const showChecker = uniqueValues(issues, (issue) => issue.checker).length > 1;

  for (const issue of issues) {
    const checkerPrefix = showChecker ? `${inlineText(issue.checker)}: ` : "";
    lines.push(`  ${checkerPrefix}${inlineText(issue.message)}`);
    if (issue.fixStrategy && !fixInHeading) {
      lines.push(`  Fix: ${inlineText(issue.fixStrategy)}`);
    }

    const occurrences = [...issue.occurrences].sort(compareOccurrences);
    if (occurrences.length === 0) {
      lines.push("  No active occurrences.");
      continue;
    }

    lines.push(...renderOccurrence(occurrences[0], color, true));
    if (occurrences.length > 1) {
      lines.push(`  + ${formatCount(occurrences.length - 1, "additional occurrence")}:`);
      for (const occurrence of occurrences.slice(1)) {
        lines.push(...renderOccurrence(occurrence, color, false));
      }
    }
  }
  return lines;
}

function renderIssues(result, color) {
  const issuesById = new Map(result.issues.map((issue) => [issue.id, issue]));
  const renderedIds = new Set();
  const blocks = [];

  for (const group of result.groups) {
    const issues = [];
    for (const issueId of group.issueIds) {
      const issue = issuesById.get(issueId);
      if (issue && !renderedIds.has(issueId)) {
        renderedIds.add(issueId);
        issues.push(issue);
      }
    }
    const rendered = renderIssueGroup(group, issues, color);
    if (rendered.length > 0) blocks.push(rendered.join("\n"));
  }

  for (const issue of result.issues) {
    if (renderedIds.has(issue.id)) continue;
    renderedIds.add(issue.id);
    const rendered = renderIssueGroup({ kind: "none" }, [issue], color);
    if (rendered.length > 0) blocks.push(rendered.join("\n"));
  }

  return blocks.length > 0 ? ["ISSUES", blocks.join("\n\n")].join("\n") : "";
}

function renderSummary(result, color) {
  const { summary } = result;
  const counts = [
    formatCount(summary.checkers, "checker"),
    formatCount(summary.issues, "issue"),
    formatCount(summary.occurrences, "occurrence"),
    formatCount(summary.affectedFiles, "affected file"),
    formatCount(summary.errors, "error"),
  ].join(", ");
  const status = inlineText(result.status).toUpperCase();
  const lines = [`${paint(status, STATUS_STYLES[result.status], color)}  chekr: ${counts}`];

  if (summary.suppressedIssues > 0 || summary.suppressedOccurrences > 0) {
    lines.push(
      `  Suppressed: ${formatCount(summary.suppressedIssues, "issue")}, ${formatCount(summary.suppressedOccurrences, "occurrence")}`,
    );
  }
  return lines.join("\n");
}

function renderErrors(errors) {
  if (errors.length === 0) return "";
  return [
    "ERRORS",
    ...errors.map((error) => `  ${inlineText(error.checker)}: ${inlineText(error.message)}`),
  ].join("\n");
}

function renderSkipped(checkers) {
  const skipped = checkers.filter((checker) => checker.status === "skipped");
  if (skipped.length === 0) return "";
  return [
    "SKIPPED",
    ...skipped.map((checker) => {
      const reason = checker.reason ? `: ${inlineText(checker.reason)}` : "";
      return `  ${inlineText(checker.name)}${reason}`;
    }),
  ].join("\n");
}

function renderDiagnostics(diagnostics) {
  if (diagnostics.length === 0) return "";
  return [
    "DIAGNOSTICS",
    ...diagnostics.map((diagnostic) => {
      const code = diagnostic.code ? `${inlineText(diagnostic.code)}: ` : "";
      const location = diagnostic.file ? inlineText(diagnostic.file) : "";
      const line = diagnostic.line !== undefined ? `:${diagnostic.line}` : "";
      const prefix = location ? `${location}${line}: ` : line ? `line ${diagnostic.line}: ` : "";
      return `  ${code}${prefix}${inlineText(diagnostic.message)}`;
    }),
  ].join("\n");
}

export function renderTerminal(result, options = {}) {
  const color = options.color === true;
  return [
    renderSummary(result, color),
    renderIssues(result, color),
    renderErrors(result.errors),
    renderSkipped(result.checkers),
    renderDiagnostics(result.diagnostics),
  ]
    .filter(Boolean)
    .join("\n\n");
}
