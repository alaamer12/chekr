import type {
  BoundaryInput,
  CauseChainEntry,
  CheckerName,
  ErrorCategory,
  ErrorCode,
  ErrorContextBag,
  ErrorOrigin,
  ExitCode,
  ExternalMessage,
  FixMessage,
  InternalMessage,
  LineNumber,
  RelativePosixPath,
  Severity,
  StackTraceText,
} from "../brands/index.ts";

/** Tagged union Result carrier (Model C: Result contract). */
export type Result<TValue, TError> =
  | { readonly ok: true; readonly value: TValue }
  | { readonly ok: false; readonly error: TError };

/** Authoritative catalog metadata entry for each `{DOMAIN}-{NNN}` code. */
export interface ErrorCatalogEntry {
  readonly origin: ErrorOrigin;
  readonly category: ErrorCategory;
  readonly exitCode: ExitCode;
  readonly summary: ExternalMessage;
}

/** Input shape for constructing a `ChekrError` through a domain factory. */
export interface ChekrErrorInit {
  readonly code: ErrorCode;
  readonly origin?: ErrorOrigin;
  readonly severity?: Severity;
  readonly category?: ErrorCategory;
  readonly internalMessage?: InternalMessage | ExternalMessage;
  readonly externalMessage: ExternalMessage;
  readonly fixMessage?: FixMessage;
  readonly context?: ErrorContextBag;
  readonly exitCode?: ExitCode;
  readonly cause?: BoundaryInput;
}

/** Segregated 4-part serialized error record emitted by reporters and agent JSON. */
export interface SerializedError {
  readonly code: ErrorCode;
  readonly origin: ErrorOrigin;
  readonly severity: Severity;
  readonly category: ErrorCategory;
  readonly message: ExternalMessage;
  readonly externalMessage: ExternalMessage;
  readonly fixMessage?: FixMessage;
  readonly checker?: CheckerName;
  readonly context?: ErrorContextBag;
  readonly internalMessage?: InternalMessage;
  readonly causeChain?: readonly CauseChainEntry[];
  readonly stack?: StackTraceText;
}

/** Structured non-fatal warning record (cache, stale override, suppression syntax). */
export interface ChekrWarning {
  readonly code: ErrorCode;
  readonly origin: ErrorOrigin;
  readonly severity: Severity;
  readonly category: ErrorCategory;
  readonly message: ExternalMessage;
  readonly externalMessage: ExternalMessage;
  readonly internalMessage?: InternalMessage;
  readonly fixMessage?: FixMessage;
  readonly checker?: CheckerName;
  readonly file?: RelativePosixPath;
  readonly line?: LineNumber;
  readonly context?: ErrorContextBag;
}
