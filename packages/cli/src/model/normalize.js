import {
  assertArray,
  assertNonEmptyString,
  assertPositiveInteger,
  assertRecord,
  cloneMetadata,
  deduplicateOccurrences,
  deterministicId,
  SEVERITIES,
} from "./internal.js";

const OCCURRENCE_NUMBER_FIELDS = ["line", "column", "endLine", "endColumn"];
const OCCURRENCE_STRING_FIELDS = ["role", "functionName", "snippet"];

function optionalString(record, field, label) {
  const value = record[field];
  if (value === undefined) return undefined;
  assertNonEmptyString(value, `${label}.${field}`);
  return value;
}

function optionalPositiveInteger(record, field, label) {
  const value = record[field];
  if (value === undefined) return undefined;
  assertPositiveInteger(value, `${label}.${field}`);
  return value;
}

export function normalizeOccurrence(raw, label = "occurrence") {
  assertRecord(raw, label);
  assertNonEmptyString(raw.file, `${label}.file`);

  const occurrence = { file: raw.file };
  for (const field of OCCURRENCE_NUMBER_FIELDS) {
    const value = optionalPositiveInteger(raw, field, label);
    if (value !== undefined) occurrence[field] = value;
  }
  for (const field of OCCURRENCE_STRING_FIELDS) {
    const value = raw[field];
    if (value === undefined) continue;
    if (typeof value !== "string") throw new TypeError(`${label}.${field} must be a string.`);
    occurrence[field] = value;
  }
  if (raw.metadata !== undefined) {
    occurrence.metadata = cloneMetadata(raw.metadata, `${label}.metadata`);
  }
  return occurrence;
}

export function normalizeIssueShape(raw, label = "issue") {
  assertRecord(raw, label);
  assertNonEmptyString(raw.rule, `${label}.rule`);
  assertNonEmptyString(raw.message, `${label}.message`);
  if (!SEVERITIES.has(raw.severity)) {
    throw new TypeError(`${label}.severity must be info, warning, or error.`);
  }
  assertArray(raw.occurrences, `${label}.occurrences`);

  const issue = {
    rule: raw.rule,
    message: raw.message.trim(),
    severity: raw.severity,
    occurrences: deduplicateOccurrences(
      raw.occurrences.map((occurrence, index) =>
        normalizeOccurrence(occurrence, `${label}.occurrences[${index}]`),
      ),
    ),
  };

  const issueId = optionalString(raw, "issueId", label);
  const fixStrategy = optionalString(raw, "fixStrategy", label);
  if (issueId !== undefined) issue.issueId = issueId;
  if (fixStrategy !== undefined) issue.fixStrategy = fixStrategy;
  if (raw.suppressWhen !== undefined) {
    if (raw.suppressWhen !== "any-occurrence") {
      throw new TypeError(`${label}.suppressWhen must be "any-occurrence" when provided.`);
    }
    issue.suppressWhen = raw.suppressWhen;
  }
  if (raw.metadata !== undefined) {
    issue.metadata = cloneMetadata(raw.metadata, `${label}.metadata`);
  }
  return issue;
}

function issueIdentity(checkerName, issue) {
  if (issue.issueId !== undefined) return ["explicit", checkerName, issue.issueId];
  return [
    "derived",
    checkerName,
    issue.rule,
    issue.message,
    issue.fixStrategy ?? null,
    issue.severity,
  ];
}

export function normalizeCanonicalIssue(raw, label = "issue") {
  assertRecord(raw, label);
  assertNonEmptyString(raw.id, `${label}.id`);
  assertNonEmptyString(raw.checker, `${label}.checker`);
  return { id: raw.id, checker: raw.checker, ...normalizeIssueShape(raw, label) };
}

function normalizeDiagnostic(raw, label) {
  assertRecord(raw, label);
  assertNonEmptyString(raw.message, `${label}.message`);
  const diagnostic = { message: raw.message };
  if (raw.code !== undefined) {
    assertNonEmptyString(raw.code, `${label}.code`);
    diagnostic.code = raw.code;
  }
  if (raw.file !== undefined) {
    assertNonEmptyString(raw.file, `${label}.file`);
    diagnostic.file = raw.file;
  }
  if (raw.line !== undefined) {
    assertPositiveInteger(raw.line, `${label}.line`);
    diagnostic.line = raw.line;
  }
  if (raw.metadata !== undefined) {
    diagnostic.metadata = cloneMetadata(raw.metadata, `${label}.metadata`);
  }
  return diagnostic;
}

export function normalizeCheckerResult(checkerName, rawResult) {
  assertNonEmptyString(checkerName, "checkerName");
  const checker = checkerName.trim();
  assertRecord(rawResult, "checker result");
  assertArray(rawResult.issues, "checker result.issues");

  const issues = rawResult.issues.map((rawIssue, index) => {
    const issue = normalizeIssueShape(rawIssue, `checker result.issues[${index}]`);
    return {
      id: deterministicId("issue", issueIdentity(checker, issue)),
      checker,
      ...issue,
    };
  });

  const rawDiagnostics = rawResult.diagnostics ?? [];
  assertArray(rawDiagnostics, "checker result.diagnostics");
  const diagnostics = rawDiagnostics.map((diagnostic, index) =>
    normalizeDiagnostic(diagnostic, `checker result.diagnostics[${index}]`),
  );

  const stats = rawResult.stats ?? {};
  assertRecord(stats, "checker result.stats");
  return { issues, diagnostics, stats: cloneMetadata(stats, "checker result.stats") };
}
