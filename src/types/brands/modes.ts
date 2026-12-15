import type { UnknownInput } from "../primitives/index.ts";

/** Closed set (Rung 2 — literal union + runtime const tuple; no `enum`). */
export const TARGET_MODES = ["full", "changed", "staged"] as const;
export type TargetMode = (typeof TARGET_MODES)[number];
const TARGET_MODE_SET: ReadonlySet<UnknownInput> = new Set(TARGET_MODES);
export function isTargetMode(value: UnknownInput): value is TargetMode {
  return TARGET_MODE_SET.has(value);
}

export const ISOLATION_MODES = ["worker", "process", "inline"] as const;
export type IsolationMode = (typeof ISOLATION_MODES)[number];
const ISOLATION_MODE_SET: ReadonlySet<UnknownInput> = new Set(ISOLATION_MODES);
export function isIsolationMode(value: UnknownInput): value is IsolationMode {
  return ISOLATION_MODE_SET.has(value);
}

export const FAMILY_TYPES = ["group", "relationship"] as const;
export type FamilyType = (typeof FAMILY_TYPES)[number];
const FAMILY_TYPE_SET: ReadonlySet<UnknownInput> = new Set(FAMILY_TYPES);
export function isFamilyType(value: UnknownInput): value is FamilyType {
  return FAMILY_TYPE_SET.has(value);
}

export const OUTPUT_FORMATS = ["agent", "terminal"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];
const OUTPUT_FORMAT_SET: ReadonlySet<UnknownInput> = new Set(OUTPUT_FORMATS);
export function isOutputFormat(value: UnknownInput): value is OutputFormat {
  return OUTPUT_FORMAT_SET.has(value);
}

export const SEVERITIES = ["info", "warning", "error"] as const;
export type Severity = (typeof SEVERITIES)[number];
const SEVERITY_SET: ReadonlySet<UnknownInput> = new Set(SEVERITIES);
export function isSeverity(value: UnknownInput): value is Severity {
  return SEVERITY_SET.has(value);
}

export const RUN_STATUSES = ["passed", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const CHECKER_STATUSES = ["passed", "failed", "error", "skipped"] as const;
export type CheckerStatus = (typeof CHECKER_STATUSES)[number];

export const SNAPSHOT_STATUSES = ["present", "deleted", "unreadable"] as const;
export type SnapshotStatus = (typeof SNAPSHOT_STATUSES)[number];

export const PARAMETER_TYPES = ["string", "number", "boolean", "json"] as const;
export type ParameterType = (typeof PARAMETER_TYPES)[number];
const PARAMETER_TYPE_SET: ReadonlySet<UnknownInput> = new Set(PARAMETER_TYPES);
export function isParameterType(value: UnknownInput): value is ParameterType {
  return PARAMETER_TYPE_SET.has(value);
}

export const EXPLICIT_GROUPING_MODES = ["rule", "fixStrategy", "checker", "severity"] as const;
export type ExplicitGroupingMode = (typeof EXPLICIT_GROUPING_MODES)[number];
const EXPLICIT_GROUPING_SET: ReadonlySet<UnknownInput> = new Set(EXPLICIT_GROUPING_MODES);
export function isExplicitGroupingMode(value: UnknownInput): value is ExplicitGroupingMode {
  return EXPLICIT_GROUPING_SET.has(value);
}

export const SUPPRESS_WHEN_MODES = ["any-occurrence"] as const;
export type SuppressWhen = (typeof SUPPRESS_WHEN_MODES)[number];

export const CHECKER_LANGUAGES = ["js", "ts"] as const;
export type CheckerLanguage = (typeof CHECKER_LANGUAGES)[number];

export const CLI_COMMANDS = ["run", "list", "validate", "init"] as const;
export type CliCommand = (typeof CLI_COMMANDS)[number];
const CLI_COMMAND_SET: ReadonlySet<UnknownInput> = new Set(CLI_COMMANDS);
export function isCliCommand(value: UnknownInput): value is CliCommand {
  return CLI_COMMAND_SET.has(value);
}

export const SKIP_REASONS = ["cancelled", "fail-fast", "parent-prepare-failed"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const OVERRIDE_SCOPES = {
  GLOBAL: "global",
  PROFILE: "profile",
  INVOCATION: "invocation",
  CHECKER: "checker",
  CHILD: "child",
} as const;
export type OverrideScope = (typeof OVERRIDE_SCOPES)[keyof typeof OVERRIDE_SCOPES];

export const OVERRIDE_SPECIFICITY = {
  DEFAULT: 0,
  ROOT_CONFIG: 1,
  CHILD_REGISTRATION: 2,
  PROFILE: 3,
  PROFILE_CHILD: 3.5,
  INVOCATION: 4,
  INVOCATION_CHILD: 4.5,
  CLI: 5,
  CLI_CHILD: 5.5,
  TIE_BREAKER: 6,
} as const;
export type OverrideSpecificity = (typeof OVERRIDE_SPECIFICITY)[keyof typeof OVERRIDE_SPECIFICITY];

export const CHECKER_SCOPES = ["file", "project"] as const;
export type CheckerScope = (typeof CHECKER_SCOPES)[number];
const CHECKER_SCOPE_SET: ReadonlySet<UnknownInput> = new Set(CHECKER_SCOPES);
export function isCheckerScope(value: UnknownInput): value is CheckerScope {
  return CHECKER_SCOPE_SET.has(value);
}
