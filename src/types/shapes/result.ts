import type {
  CanonicalGroupId,
  CanonicalIssueId,
  CheckerLanguage,
  CheckerName,
  CheckerStatus,
  CliCommand,
  CliText,
  DescriptionText,
  DocstringText,
  DurationMs,
  ExitCode,
  ExplicitGroupingMode,
  FamilyType,
  FeatureFlag,
  FileCount,
  FileText,
  IsolationMode,
  NonNegativeCount,
  RootCheckerName,
  RunStatus,
  SkipReason,
  WorkerCount,
  WorkerId,
} from "../brands/index.ts";
import type { CanonicalIssue, Diagnostic } from "./checker.ts";
import type { FamilyTreeMeta } from "./config.ts";
import type { ChekrWarning, SerializedError } from "./errors.ts";

export interface CheckerSummary {
  readonly name: CheckerName;
  readonly parent?: RootCheckerName;
  readonly familyType?: FamilyType;
  readonly doc?: DocstringText;
  readonly description?: DescriptionText;
  readonly status: CheckerStatus;
  readonly issueIds: readonly CanonicalIssueId[];
  readonly durationMs: DurationMs;
  readonly filesScanned: FileCount;
  readonly reason?: SkipReason;
  readonly cached?: FeatureFlag;
}

export interface ExecutionTreeChild {
  readonly name: CheckerName;
  readonly localName: CheckerName;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
  readonly status: CheckerStatus;
  readonly durationMs: DurationMs;
  readonly issueCount: NonNegativeCount;
  readonly filesScanned: FileCount;
  readonly reason?: SkipReason;
}

export interface ExecutionTreeNode {
  readonly name: RootCheckerName;
  readonly doc?: DocstringText;
  readonly language?: CheckerLanguage;
  readonly description: DescriptionText;
  readonly familyType?: FamilyType;
  readonly status: CheckerStatus;
  readonly durationMs: DurationMs;
  readonly issueCount: NonNegativeCount;
  readonly filesScanned?: FileCount;
  readonly children: readonly ExecutionTreeChild[];
}

export type GroupKind = "auto" | "none" | ExplicitGroupingMode;

export interface IssueGroup {
  readonly id: CanonicalGroupId;
  readonly kind: GroupKind;
  readonly issueIds: readonly CanonicalIssueId[];
}

export interface RunSummary {
  readonly checkers: NonNegativeCount;
  readonly issues: NonNegativeCount;
  readonly occurrences: NonNegativeCount;
  readonly affectedFiles: FileCount;
  readonly errors: NonNegativeCount;
  readonly warnings: NonNegativeCount;
  readonly suppressedIssues: NonNegativeCount;
  readonly suppressedOccurrences: NonNegativeCount;
  readonly totalFiles?: FileCount;
  readonly workers?: NonNegativeCount;
  readonly durationMs?: DurationMs;
}

export interface RunResult {
  readonly schemaVersion: 3;
  readonly status: RunStatus;
  readonly passed: FeatureFlag;
  readonly summary: RunSummary;
  readonly tree: readonly ExecutionTreeNode[];
  readonly checkers: readonly CheckerSummary[];
  readonly issues: readonly CanonicalIssue[];
  readonly groups: readonly IssueGroup[];
  readonly errors: readonly SerializedError[];
  readonly warnings: readonly ChekrWarning[];
  readonly diagnostics: readonly Diagnostic[];
  readonly _sources?: Readonly<Record<CliText, FileText>>;
}

/** Tagged union of real-time lifecycle events streamed to the CLI live renderer. */
export type RunEvent =
  | {
      readonly type: "run-start";
      readonly families: readonly FamilyTreeMeta[];
      readonly totalTasks: NonNegativeCount;
      readonly totalFiles: FileCount;
      readonly workers: WorkerCount;
      readonly isolation: IsolationMode;
    }
  | {
      readonly type: "family-start";
      readonly checker: RootCheckerName;
      readonly familyType: FamilyType;
      readonly doc?: DocstringText;
      readonly description: DescriptionText;
      readonly workerId: WorkerId;
    }
  | {
      readonly type: "family-end";
      readonly checker: RootCheckerName;
      readonly workerId: WorkerId;
    }
  | {
      readonly type: "checker-start";
      readonly checker: CheckerName;
      readonly parent?: RootCheckerName;
      readonly familyType?: FamilyType;
      readonly doc?: DocstringText;
      readonly description: DescriptionText;
      readonly filesTotal: FileCount;
      readonly workerId: WorkerId;
    }
  | {
      readonly type: "checker-end";
      readonly checker: CheckerName;
      readonly summary: CheckerSummary;
      readonly workerId: WorkerId;
    }
  | {
      readonly type: "run-end";
      readonly status: RunStatus;
      readonly summary: RunSummary;
      readonly tree: readonly ExecutionTreeNode[];
    };

export interface CliOutcome {
  readonly exitCode: ExitCode;
  readonly stdout: CliText;
  readonly stderr: CliText;
}

export interface ParsedFlags {
  readonly config?: CliText;
  readonly path?: CliText;
  readonly "group-by"?: CliText;
  readonly format?: CliText;
  readonly concurrency?: CliText;
  readonly isolation?: CliText;
  readonly param?: readonly CliText[];
  readonly checker?: readonly CliText[];
  readonly changed?: FeatureFlag;
  readonly staged?: FeatureFlag;
  readonly "fail-fast"?: FeatureFlag;
  readonly progress?: FeatureFlag;
  readonly "no-progress"?: FeatureFlag;
  readonly "no-cache"?: FeatureFlag;
  readonly timeout?: CliText;
  readonly debug?: FeatureFlag;
  readonly force?: FeatureFlag;
  readonly ts?: FeatureFlag;
  readonly help?: FeatureFlag;
  readonly version?: FeatureFlag;
}

export interface ParsedArgv {
  readonly command: CliCommand;
  readonly commandExplicit: FeatureFlag;
  readonly flags: ParsedFlags;
  readonly invocation?: CliText;
  readonly help: FeatureFlag;
  readonly version: FeatureFlag;
}

export interface CliContext {
  readonly cwd: CliText;
  readonly isTTY: FeatureFlag;
  readonly isStderrTTY: FeatureFlag;
  readonly writeStderr?: (chunk: CliText) => void;
  readonly signal?: AbortSignal;
}
