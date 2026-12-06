export type Severity = "info" | "warning" | "error";
export type ParameterType = "string" | "number" | "boolean" | "json";
export type TargetMode = "full" | "changed" | "staged";
export type FileStatus = "present" | "deleted" | "unreadable";
export type OutputFormat = "agent" | "terminal";
export type CheckerStatus = "passed" | "failed" | "error" | "skipped";
export type RunStatus = "passed" | "failed" | "cancelled";

export interface ParameterDefinition {
  type: ParameterType;
  default?: unknown;
  description?: string;
  validate?: (value: unknown) => void;
}

export interface FileSnapshot {
  path: string;
  text: string | null;
  status: FileStatus;
  changed: boolean;
  contentHash: string | null;
}

export interface ProgressUpdate {
  phase: string;
  completed: number;
  total: number;
}

export interface CheckerCache {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export interface CheckerPrepareInput {
  cwd: string;
  files: readonly FileSnapshot[];
  params: Readonly<Record<string, unknown>>;
  signal: AbortSignal;
  progress: (update: ProgressUpdate) => void;
  cache: CheckerCache;
}

export interface CheckerRunInput extends CheckerPrepareInput {
  prepared: unknown;
}

export interface Occurrence {
  file: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  role?: string;
  functionName?: string;
  snippet?: string;
  metadata?: Record<string, unknown>;
}

export interface Issue {
  issueId?: string;
  rule: string;
  message: string;
  severity: Severity;
  fixStrategy?: string;
  suppressWhen?: "any-occurrence";
  occurrences: Occurrence[];
  metadata?: Record<string, unknown>;
}

export interface Diagnostic {
  checker?: string;
  code?: string;
  message: string;
  file?: string;
  line?: number;
  metadata?: Record<string, unknown>;
}

export interface CheckerResult {
  issues: Issue[];
  diagnostics?: Diagnostic[];
  stats?: Record<string, unknown>;
}

export interface CheckerDefinition {
  name: string;
  description: string;
  parameters?: Record<string, ParameterDefinition>;
  prepare?: (input: CheckerPrepareInput) => unknown | Promise<unknown>;
  run: (input: CheckerRunInput) => CheckerResult | Promise<CheckerResult>;
  dispose?: (prepared: unknown) => void | Promise<void>;
}

export interface TargetDefinition {
  root?: string;
  mode?: TargetMode;
  include?: string[];
  exclude?: string[];
  gitignore?: boolean | string;
}

export interface CheckerRegistration {
  module: string;
  target: string;
  params?: Record<string, unknown>;
}

export type GroupingConfig =
  | "auto"
  | "none"
  | { by: "rule" | "fixStrategy" | "checker" | "severity" };

export interface ProfileDefinition {
  failFast?: boolean;
  grouping?: GroupingConfig;
  format?: OutputFormat;
  params?: Record<string, Record<string, unknown>>;
}

export interface InvocationDefinition {
  profile?: string;
  checkers?: string[];
  targets?: Record<string, TargetMode>;
  params?: Record<string, Record<string, unknown>>;
}

export interface ChekrConfig {
  targets: Record<string, TargetDefinition>;
  checkers: Record<string, CheckerRegistration>;
  profiles?: Record<string, ProfileDefinition>;
  invocations?: Record<string, InvocationDefinition>;
}

export interface RunOptions {
  cwd?: string;
  configPath?: string;
  invocation?: string;
  checkers?: string[];
  targets?: Record<string, TargetMode>;
  params?: Record<string, Record<string, unknown>>;
  failFast?: boolean;
  grouping?: GroupingConfig;
  format?: OutputFormat;
  signal?: AbortSignal;
  onProgress?: (checker: string, update: ProgressUpdate) => void;
}

export interface CheckerError {
  checker: string;
  message: string;
  stack?: string;
}

export interface CheckerSummary {
  name: string;
  status: CheckerStatus;
  issueIds: string[];
  reason?: string;
}

export interface CanonicalIssue extends Issue {
  id: string;
  checker: string;
}

export interface IssueGroup {
  id: string;
  kind: "auto" | "rule" | "fixStrategy" | "checker" | "severity" | "none";
  issueIds: string[];
}

export interface RunSummary {
  checkers: number;
  issues: number;
  occurrences: number;
  affectedFiles: number;
  errors: number;
  suppressedIssues: number;
  suppressedOccurrences: number;
}

export interface RunResult {
  schemaVersion: 1;
  status: RunStatus;
  passed: boolean;
  summary: RunSummary;
  checkers: CheckerSummary[];
  issues: CanonicalIssue[];
  groups: IssueGroup[];
  errors: CheckerError[];
  diagnostics: Diagnostic[];
}

export interface TerminalRenderOptions {
  color?: boolean;
}

export function formatAgentJson(result: RunResult): string;
export function renderTerminal(result: RunResult, options?: TerminalRenderOptions): string;
export function defineConfig<T extends ChekrConfig>(config: T): T;
export function defineChecker<T extends CheckerDefinition>(checker: T): T;
