import type {
  AbsolutePath,
  CanonicalIssue,
  CheckerName,
  CheckerSummary,
  ChekrWarning,
  Diagnostic,
  ExecutionUnit,
  FileSnapshot,
  Occurrence,
  PackageVersion,
  ProgressUpdate,
  RunEvent,
  SerializedError,
  TargetFingerprint,
} from "../../types/index.ts";

export interface UnitExecutionOutcome {
  readonly summaries: readonly CheckerSummary[];
  readonly issues: readonly CanonicalIssue[];
  readonly errors: readonly SerializedError[];
  readonly warnings: readonly ChekrWarning[];
  readonly diagnostics: readonly Diagnostic[];
  readonly suppressedIssues: readonly CanonicalIssue[];
  readonly suppressedOccurrences: readonly Occurrence[];
  readonly cancelled: boolean;
}

export interface TargetTransferEntry {
  readonly fingerprint: TargetFingerprint;
  readonly files: readonly FileSnapshot[];
}

export type ParentToWorkerMessage =
  | {
      readonly type: "run";
      readonly taskId: number;
      readonly unit: ExecutionUnit;
      readonly cwd: AbsolutePath;
      readonly targetsPayload: Readonly<Record<string, TargetTransferEntry>>;
      readonly fingerprintsByTarget: Readonly<Record<string, TargetFingerprint>>;
      readonly failFast: boolean;
      readonly debug: boolean;
      readonly cacheEnabled: boolean;
      readonly envFingerprint: string;
      readonly version: PackageVersion;
    }
  | {
      readonly type: "abort";
      readonly taskId: number;
      readonly reason: string;
    }
  | {
      readonly type: "shutdown";
    };

export type WorkerToParentMessage =
  | {
      readonly type: "progress";
      readonly taskId: number;
      readonly checker: CheckerName;
      readonly update: ProgressUpdate;
    }
  | {
      readonly type: "event";
      readonly taskId: number;
      readonly event: RunEvent;
    }
  | {
      readonly type: "result";
      readonly taskId: number;
      readonly result: UnitExecutionOutcome;
    }
  | {
      readonly type: "fatal";
      readonly taskId: number;
      readonly error: { readonly message: string; readonly stack?: string };
    };
