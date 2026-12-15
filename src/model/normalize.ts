import {
  type CanonicalIssue,
  type ColumnNumber,
  type Diagnostic,
  type ExplicitIssueId,
  type FixStrategy,
  type JsonValue,
  type LineNumber,
  type MessageText,
  type MetadataBag,
  type NonEmptyString,
  type NormalizedCheckerResult,
  type Occurrence,
  type OpaqueRecord,
  type RuleName,
  type Severity,
  type SnippetText,
  type SuppressWhen,
  toCanonicalIssueId,
  toCheckerName,
  toColumnNumber,
  toExplicitIssueId,
  toFixStrategy,
  toLineNumber,
  toRelativePosixPath,
  toRuleName,
} from "../types/index.ts";
import {
  assertArray,
  assertNonEmptyString,
  assertPositiveInteger,
  assertRecord,
  cloneMetadata,
  deduplicateOccurrences,
  deterministicId,
  isSeverity,
} from "./internal.ts";

function checkedLineNumber(value: unknown, label: string): LineNumber {
  assertPositiveInteger(value, label);
  return toLineNumber(value);
}

function checkedColumnNumber(value: unknown, label: string): ColumnNumber {
  assertPositiveInteger(value, label);
  return toColumnNumber(value);
}

function checkedNonEmptyString(value: unknown, label: string): NonEmptyString {
  assertNonEmptyString(value, label);
  return value;
}

function optionalString(record: OpaqueRecord, field: string, label: string): string | undefined {
  const value = record[field];
  if (value === undefined) return undefined;
  assertNonEmptyString(value, `${label}.${field}`);
  return value;
}

export function normalizeOccurrence(raw: unknown, label = "occurrence"): Occurrence {
  assertRecord(raw, label);
  assertNonEmptyString(raw["file"], `${label}.file`);

  const file = toRelativePosixPath(raw["file"], `${label}.file`);
  const line =
    raw["line"] !== undefined ? checkedLineNumber(raw["line"], `${label}.line`) : undefined;
  const column =
    raw["column"] !== undefined ? checkedColumnNumber(raw["column"], `${label}.column`) : undefined;
  const endLine =
    raw["endLine"] !== undefined
      ? checkedLineNumber(raw["endLine"], `${label}.endLine`)
      : undefined;
  const endColumn =
    raw["endColumn"] !== undefined
      ? checkedColumnNumber(raw["endColumn"], `${label}.endColumn`)
      : undefined;

  const readOptStr = (key: string): SnippetText | undefined => {
    const value = raw[key];
    if (value === undefined) return undefined;
    if (typeof value !== "string") throw new TypeError(`${label}.${key} must be a string.`);
    return value as SnippetText;
  };

  const role = readOptStr("role");
  const functionName = readOptStr("functionName");
  const snippet = readOptStr("snippet");
  const metadata: MetadataBag | undefined =
    raw["metadata"] !== undefined ? cloneMetadata(raw["metadata"], `${label}.metadata`) : undefined;

  return {
    file,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
    ...(endLine !== undefined ? { endLine } : {}),
    ...(endColumn !== undefined ? { endColumn } : {}),
    ...(role !== undefined ? { role } : {}),
    ...(functionName !== undefined ? { functionName } : {}),
    ...(snippet !== undefined ? { snippet } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

interface NormalizedIssueBody {
  readonly issueId?: ExplicitIssueId;
  readonly rule: RuleName;
  readonly message: MessageText;
  readonly severity: Severity;
  readonly fixStrategy?: FixStrategy;
  readonly suppressWhen?: SuppressWhen;
  readonly occurrences: readonly Occurrence[];
  readonly metadata?: MetadataBag;
}

export function normalizeIssueShape(raw: unknown, label = "issue"): NormalizedIssueBody {
  assertRecord(raw, label);
  assertNonEmptyString(raw["rule"], `${label}.rule`);
  assertNonEmptyString(raw["message"], `${label}.message`);
  if (!isSeverity(raw["severity"])) {
    throw new TypeError(`${label}.severity must be info, warning, or error.`);
  }
  assertArray(raw["occurrences"], `${label}.occurrences`);

  const rule = toRuleName(raw["rule"], `${label}.rule`);
  const message = raw["message"].trim() as MessageText;
  const severity: Severity = raw["severity"];
  const occurrences = deduplicateOccurrences(
    raw["occurrences"].map((occ, index) =>
      normalizeOccurrence(occ, `${label}.occurrences[${index}]`),
    ),
  );

  const rawIssueId = optionalString(raw, "issueId", label);
  const rawFixStrategy = optionalString(raw, "fixStrategy", label);
  const issueId = rawIssueId !== undefined ? toExplicitIssueId(rawIssueId) : undefined;
  const fixStrategy = rawFixStrategy !== undefined ? toFixStrategy(rawFixStrategy) : undefined;

  let suppressWhen: SuppressWhen | undefined;
  if (raw["suppressWhen"] !== undefined) {
    if (raw["suppressWhen"] !== "any-occurrence") {
      throw new TypeError(`${label}.suppressWhen must be "any-occurrence" when provided.`);
    }
    suppressWhen = "any-occurrence";
  }

  const metadata =
    raw["metadata"] !== undefined ? cloneMetadata(raw["metadata"], `${label}.metadata`) : undefined;

  return {
    rule,
    message,
    severity,
    occurrences,
    ...(issueId !== undefined ? { issueId } : {}),
    ...(fixStrategy !== undefined ? { fixStrategy } : {}),
    ...(suppressWhen !== undefined ? { suppressWhen } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

function issueIdentity(checkerName: string, issue: NormalizedIssueBody): JsonValue {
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

export function normalizeCanonicalIssue(raw: unknown, label = "issue"): CanonicalIssue {
  assertRecord(raw, label);
  assertNonEmptyString(raw["id"], `${label}.id`);
  assertNonEmptyString(raw["checker"], `${label}.checker`);
  return {
    id: toCanonicalIssueId(raw["id"], `${label}.id`),
    checker: toCheckerName(raw["checker"], `${label}.checker`),
    ...normalizeIssueShape(raw, label),
  };
}

function normalizeDiagnostic(raw: unknown, label: string): Diagnostic {
  assertRecord(raw, label);
  assertNonEmptyString(raw["message"], `${label}.message`);
  const code =
    raw["code"] !== undefined ? checkedNonEmptyString(raw["code"], `${label}.code`) : undefined;
  const file =
    raw["file"] !== undefined
      ? toRelativePosixPath(checkedNonEmptyString(raw["file"], `${label}.file`))
      : undefined;
  const line =
    raw["line"] !== undefined ? checkedLineNumber(raw["line"], `${label}.line`) : undefined;
  const metadata =
    raw["metadata"] !== undefined ? cloneMetadata(raw["metadata"], `${label}.metadata`) : undefined;

  return {
    message: raw["message"] as MessageText,
    ...(code !== undefined ? { code: code as MessageText } : {}),
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

export function normalizeCheckerResult(
  checkerName: string,
  rawResult: unknown,
): NormalizedCheckerResult {
  assertNonEmptyString(checkerName, "checkerName");
  const checker = toCheckerName(checkerName.trim(), "checkerName");
  assertRecord(rawResult, "checker result");
  assertArray(rawResult["issues"], "checker result.issues");

  const issues: CanonicalIssue[] = rawResult["issues"].map((rawIssue, index) => {
    const issue = normalizeIssueShape(rawIssue, `checker result.issues[${index}]`);
    return {
      id: toCanonicalIssueId(deterministicId("issue", issueIdentity(checker, issue))),
      checker,
      ...issue,
    };
  });

  const rawDiagnostics = rawResult["diagnostics"] ?? [];
  assertArray(rawDiagnostics, "checker result.diagnostics");
  const diagnostics = rawDiagnostics.map((diagnostic, index) =>
    normalizeDiagnostic(diagnostic, `checker result.diagnostics[${index}]`),
  );

  const rawStats = rawResult["stats"] ?? {};
  assertRecord(rawStats, "checker result.stats");
  return {
    issues,
    diagnostics,
    stats: cloneMetadata(rawStats, "checker result.stats"),
  };
}
