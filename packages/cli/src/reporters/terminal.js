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

function renderCodeFrame(occurrence, sources, color, indent) {
  const lines = [];
  if (occurrence.snippet) {
    const snippetLines = cleanText(occurrence.snippet).split("\n");
    while (snippetLines.length > 0 && snippetLines.at(-1).trim() === "") {
      snippetLines.pop();
    }
    const baseLine = occurrence.line ?? 1;
    const gutterWidth = String(baseLine + snippetLines.length - 1).length;
    snippetLines.forEach((snippetLine, idx) => {
      const lineNum = String(baseLine + idx).padStart(Math.max(gutterWidth, 3), " ");
      lines.push(
        `${indent}${paint(`${lineNum} │`, "2", color)} ${snippetLine.replace(/\s+$/, "")}`,
      );
    });
    if (occurrence.column !== undefined && occurrence.column > 0) {
      const span =
        occurrence.endColumn && occurrence.endColumn > occurrence.column
          ? occurrence.endColumn - occurrence.column
          : 4;
      const pad = " ".repeat(Math.max(gutterWidth, 3));
      const carets = " ".repeat(occurrence.column - 1) + paint("^".repeat(span), "1;31", color);
      lines.push(`${indent}${paint(`${pad} │`, "2", color)} ${carets}`);
    }
    return lines;
  }

  if (sources && occurrence.line !== undefined && Object.hasOwn(sources, occurrence.file)) {
    const fileLines = cleanText(sources[occurrence.file]).split("\n");
    const targetLine = fileLines[occurrence.line - 1];
    if (targetLine !== undefined) {
      const lineNum = String(occurrence.line).padStart(4, " ");
      lines.push(`${indent}${paint(`${lineNum} │`, "2", color)} ${targetLine.replace(/\s+$/, "")}`);
      if (occurrence.column !== undefined && occurrence.column > 0) {
        const span =
          occurrence.endColumn && occurrence.endColumn > occurrence.column
            ? occurrence.endColumn - occurrence.column
            : 4;
        const carets = " ".repeat(occurrence.column - 1) + paint("^".repeat(span), "1;31", color);
        lines.push(`${indent}${paint("     │", "2", color)} ${carets}`);
      }
    }
  }
  return lines;
}

function renderOccurrence(occurrence, sources, color, includeFrame, branch, cont) {
  const lines = [`    ${branch} ${paint(formatOccurrenceLocation(occurrence), "36", color)}`];
  const qualifiers = [];
  if (occurrence.role) qualifiers.push(inlineText(occurrence.role));
  if (occurrence.functionName) {
    qualifiers.push(`function ${inlineText(occurrence.functionName)}`);
  }
  if (qualifiers.length > 0) lines[0] += ` (${qualifiers.join(", ")})`;

  if (includeFrame) {
    lines.push(...renderCodeFrame(occurrence, sources, color, `    ${cont}  `));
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

function renderExecutionTree(result, color) {
  const tree = result.tree;
  if (!Array.isArray(tree) || tree.length === 0) return "";

  const lines = [
    `  ${paint("EXECUTION TREE", "1", color)}`,
    `  ${paint("─".repeat(70), "2", color)}`,
  ];

  for (const node of tree) {
    const icon =
      node.status === "passed"
        ? paint("✓", "1;32", color)
        : node.status === "skipped"
          ? paint("⊘", "1;33", color)
          : paint("✗", "1;31", color);
    const langBadge = node.language ? paint(` [${node.language}]`, "2", color) : "";
    const familyBadge = node.familyType ? paint(` [${node.familyType}]`, "2", color) : "";
    const timing = paint(`(${node.durationMs ?? 0}ms)`, "2", color);
    lines.push(
      `  ${icon} ${paint(inlineText(node.name), "1", color)}${langBadge}${familyBadge}  ${timing}`,
    );

    const doc = node.doc || node.description;
    if (doc) {
      for (const docLine of cleanText(doc).split("\n")) {
        const clean = inlineText(docLine);
        if (clean) lines.push(`  ${paint("│", "2", color)} ${paint(clean, "2", color)}`);
      }
    }

    if (!node.children || node.children.length === 0) {
      const countLabel =
        node.status === "error"
          ? paint("error", "1;31", color)
          : node.status === "skipped"
            ? paint("skipped", "1;33", color)
            : node.issueCount > 0
              ? paint(formatCount(node.issueCount, "issue"), "1;31", color)
              : paint("0 issues", "2", color);
      lines.push(
        `  └── ${icon} ${inlineText(node.name).padEnd(24)} ${countLabel} ${paint(`· ${node.durationMs ?? 0}ms`, "2", color)}`,
      );
    } else {
      node.children.forEach((child, index) => {
        const isLast = index === node.children.length - 1;
        const branch = isLast ? "└──" : "├──";
        const cIcon =
          child.status === "passed"
            ? paint("✓", "1;32", color)
            : child.status === "skipped"
              ? paint("⊘", "1;33", color)
              : paint("✗", "1;31", color);
        const countLabel =
          child.status === "error"
            ? paint("error", "1;31", color)
            : child.status === "skipped"
              ? paint(`skipped (${child.reason ?? "skipped"})`, "1;33", color)
              : child.issueCount > 0
                ? paint(formatCount(child.issueCount, "issue"), "1;31", color)
                : paint("0 issues", "2", color);
        lines.push(
          `  ${branch} ${cIcon} ${inlineText(child.name).padEnd(24)} ${countLabel} ${paint(`· ${child.durationMs ?? 0}ms`, "2", color)}`,
        );
      });
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

function renderIssueGroup(group, issues, sources, color) {
  if (issues.length === 0) return [];

  const occurrenceCount = issues.reduce((total, issue) => total + issue.occurrences.length, 0);
  const severities = uniqueValues(issues, (issue) => issue.severity);
  const severity = severities.length === 1 ? inlineText(severities[0]).toUpperCase() : "MIXED";
  const severityStyle = severities.length === 1 ? SEVERITY_STYLES[severities[0]] : "1";
  const { label, fixInHeading = false } = describeGroup(group, issues);
  const counts = `${formatCount(issues.length, "issue")}, ${formatCount(occurrenceCount, "occurrence")}`;
  const lines = [
    `  ${paint(severity, severityStyle, color)}  ${paint(label, "1", color)} ${paint(`(${counts})`, "2", color)}`,
  ];
  const showChecker = uniqueValues(issues, (issue) => issue.checker).length > 1;

  for (const issue of issues) {
    const checkerPrefix = showChecker ? `${inlineText(issue.checker)}: ` : "";
    lines.push(`  ● ${checkerPrefix}${inlineText(issue.message)}`);
    if (issue.fixStrategy && !fixInHeading) {
      lines.push(`    ${paint(`Fix: ${inlineText(issue.fixStrategy)}`, "2", color)}`);
    }

    const occurrences = [...issue.occurrences].sort(compareOccurrences);
    if (occurrences.length === 0) {
      lines.push("    No active occurrences.");
      continue;
    }

    const hasMore = occurrences.length > 1;
    lines.push(
      ...renderOccurrence(
        occurrences[0],
        sources,
        color,
        true,
        hasMore ? "├─" : "└─",
        hasMore ? "│" : " ",
      ),
    );
    if (hasMore) {
      lines.push(
        `    ├─ ${paint(`+ ${formatCount(occurrences.length - 1, "additional occurrence")}:`, "2", color)}`,
      );
      occurrences.slice(1).forEach((occurrence, idx, rest) => {
        const isLast = idx === rest.length - 1;
        lines.push(
          ...renderOccurrence(
            occurrence,
            sources,
            color,
            false,
            isLast ? "└─" : "├─",
            isLast ? " " : "│",
          ),
        );
      });
    }
  }
  return lines;
}

function renderIssues(result, color) {
  const sources = result._sources;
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
    const rendered = renderIssueGroup(group, issues, sources, color);
    if (rendered.length > 0) blocks.push(rendered.join("\n"));
  }

  for (const issue of result.issues) {
    if (renderedIds.has(issue.id)) continue;
    renderedIds.add(issue.id);
    const rendered = renderIssueGroup({ kind: "none" }, [issue], sources, color);
    if (rendered.length > 0) blocks.push(rendered.join("\n"));
  }

  return blocks.length > 0
    ? [
        `  ${paint("ISSUES", "1", color)}`,
        `  ${paint("─".repeat(70), "2", color)}`,
        blocks.join("\n\n"),
      ].join("\n")
    : "";
}

function renderSummary(result, color) {
  const { summary } = result;
  const status = inlineText(result.status).toUpperCase();
  const statusIcon =
    result.status === "passed" ? "✓" : result.status === "cancelled" ? "⊘" : "✗";
  const metaParts = [];
  if (summary.totalFiles !== undefined) metaParts.push(formatCount(summary.totalFiles, "file"));
  if (summary.workers !== undefined) metaParts.push(formatCount(summary.workers, "worker"));
  if (summary.durationMs !== undefined) metaParts.push(`${summary.durationMs}ms`);
  const metaSuffix = metaParts.length > 0 ? ` · ${metaParts.join(" · ")}` : "";

  const counts = [
    formatCount(summary.checkers, "checker"),
    formatCount(summary.issues, "issue"),
    formatCount(summary.occurrences, "occurrence"),
    formatCount(summary.affectedFiles, "affected file"),
    formatCount(summary.errors, "error"),
    ...(summary.warnings > 0 ? [formatCount(summary.warnings, "warning")] : []),
  ].join(", ");

  const lines = [
    `┌${"─".repeat(72)}┐`,
    `│  ${paint(`${statusIcon} ${status}`, STATUS_STYLES[result.status], color)}  chekr${paint(metaSuffix, "2", color)}`,
    `│  ${counts}`,
  ];

  if (summary.suppressedIssues > 0 || summary.suppressedOccurrences > 0) {
    lines.push(
      `│  Suppressed: ${formatCount(summary.suppressedIssues, "issue")}, ${formatCount(summary.suppressedOccurrences, "occurrence")}`,
    );
  }
  lines.push(`└${"─".repeat(72)}┘`);
  return lines.join("\n");
}

function renderErrors(errors, color) {
  if (!errors || errors.length === 0) return "";
  const lines = [
    `  ${paint("ERRORS", "1;31", color)}`,
    `  ${paint("─".repeat(70), "2", color)}`,
  ];
  for (const error of errors) {
    const code = error.code ? `[${inlineText(error.code)}] ` : "";
    const origin = error.origin ? paint(`(${inlineText(error.origin)}) `, "2", color) : "";
    const checker = error.checker ? `${inlineText(error.checker)}: ` : "";
    const message = inlineText(error.externalMessage ?? error.message ?? "Unknown error");
    lines.push(`  ${paint("✗", "1;31", color)} ${paint(code, "1;31", color)}${origin}${checker}${message}`);
    if (error.fixMessage) {
      lines.push(`    ${paint(`Fix: ${inlineText(error.fixMessage)}`, "2", color)}`);
    }
  }
  return lines.join("\n");
}

function renderWarnings(warnings, color) {
  if (!warnings || warnings.length === 0) return "";
  const lines = [
    `  ${paint("WARNINGS", "1;33", color)}`,
    `  ${paint("─".repeat(70), "2", color)}`,
  ];
  for (const warning of warnings) {
    const code = warning.code ? `[${inlineText(warning.code)}] ` : "";
    const origin = warning.origin ? paint(`(${inlineText(warning.origin)}) `, "2", color) : "";
    const location = warning.file
      ? `${inlineText(warning.file)}${warning.line !== undefined ? `:${warning.line}` : ""}: `
      : "";
    const message = inlineText(warning.externalMessage ?? warning.message ?? "Warning");
    lines.push(`  ${paint("⚠", "1;33", color)} ${paint(code, "1;33", color)}${origin}${location}${message}`);
    if (warning.fixMessage) {
      lines.push(`    ${paint(`Fix: ${inlineText(warning.fixMessage)}`, "2", color)}`);
    }
  }
  return lines.join("\n");
}

function renderSkipped(checkers, color) {
  const skipped = checkers.filter((checker) => checker.status === "skipped");
  if (skipped.length === 0) return "";
  return [
    `  ${paint("SKIPPED", "1;33", color)}`,
    `  ${paint("─".repeat(70), "2", color)}`,
    ...skipped.map((checker) => {
      const reason = checker.reason ? `: ${inlineText(checker.reason)}` : "";
      return `  ⊘ ${inlineText(checker.name)}${reason}`;
    }),
  ].join("\n");
}

function renderDiagnostics(diagnostics, color) {
  const nonSuppressed = (diagnostics ?? []).filter((d) => !d.code?.startsWith("SUP-"));
  if (nonSuppressed.length === 0) return "";
  return [
    `  ${paint("DIAGNOSTICS", "1", color)}`,
    `  ${paint("─".repeat(70), "2", color)}`,
    ...nonSuppressed.map((diagnostic) => {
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
    renderExecutionTree(result, color),
    renderIssues(result, color),
    renderErrors(result.errors, color),
    renderWarnings(result.warnings, color),
    renderSkipped(result.checkers, color),
    renderDiagnostics(result.diagnostics, color),
  ]
    .filter(Boolean)
    .join("\n\n");
}
