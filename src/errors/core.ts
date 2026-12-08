import {
  type CauseChainEntry,
  type CheckerName,
  type ChekrErrorInit,
  type ChekrWarning,
  type ErrorCategory,
  type ErrorCode,
  type ErrorContextBag,
  type ErrorOrigin,
  type ExitCode,
  type ExternalMessage,
  type FixMessage,
  type InternalMessage,
  isErrorCode,
  type LineNumber,
  type RelativePosixPath,
  type Result,
  type SerializedError,
  type Severity,
  type StackTraceText,
  toExternalMessage,
  toFixMessage,
  toInternalMessage,
} from "../types/index.ts";

const VALID_ORIGINS: ReadonlySet<string> = new Set(["internal", "external"]);
const VALID_SEVERITIES: ReadonlySet<string> = new Set(["error", "warning", "info"]);

const SENSITIVE_KEY_PATTERN =
  /(?:^|[_.-])(secret|token|password|passwd|pwd|api[_-]?key|private[_-]?key|access[_-]?key|auth(?:orization)?|cookie|credential|session[_-]?id|bearer|client[_-]?secret|signing[_-]?key)(?:$|[_.-])/i;

const SENSITIVE_VALUE_PATTERNS: readonly RegExp[] = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  /-----BEGIN\s+(?:RSA|EC|OPENSSH|PRIVATE)\s+KEY-----[\s\S]*?-----END[^-]+-----/g,
];

export function isSensitiveKey(key: unknown): boolean {
  return typeof key === "string" && SENSITIVE_KEY_PATTERN.test(key);
}

export function containsSecretPattern(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return SENSITIVE_VALUE_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(value);
  });
}

export function redactText(text: string): string {
  let sanitized = text;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    pattern.lastIndex = 0;
    sanitized = sanitized.replace(pattern, "[REDACTED]");
  }
  return sanitized;
}

export function redactSensitive(value: unknown, ancestors: Set<object> = new Set()): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactText(value);
  if (typeof value !== "object") return value;
  if (ancestors.has(value)) return "[Circular]";

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactSensitive(item, ancestors));
    }
    const clean: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      clean[key] = isSensitiveKey(key) ? "[REDACTED]" : redactSensitive(entry, ancestors);
    }
    return clean;
  } finally {
    ancestors.delete(value);
  }
}

export class ChekrError extends Error {
  public readonly code: ErrorCode;
  public readonly origin: ErrorOrigin;
  public readonly severity: Severity;
  public readonly category: ErrorCategory;
  public readonly internalMessage: InternalMessage;
  public readonly externalMessage: ExternalMessage;
  public readonly fixMessage: FixMessage | undefined;
  public readonly context: ErrorContextBag | undefined;
  public readonly exitCode: ExitCode;

  public constructor(init: ChekrErrorInit) {
    const {
      code,
      origin = "internal",
      severity = "error",
      category = "internal",
      internalMessage,
      externalMessage,
      fixMessage,
      context,
      exitCode = 2,
      cause,
    } = init;

    if (!isErrorCode(code)) {
      throw new TypeError(`Error code "${String(code)}" must match {DOMAIN_PREFIX}-{NNN}`);
    }
    if (!VALID_ORIGINS.has(origin)) {
      throw new TypeError(`Error origin "${String(origin)}" must be "internal" or "external"`);
    }
    if (!VALID_SEVERITIES.has(severity)) {
      throw new TypeError(
        `Error severity "${String(severity)}" must be "error", "warning", or "info"`,
      );
    }

    const safeExternal = toExternalMessage(
      redactText(externalMessage || internalMessage || "An error occurred."),
    );
    const safeInternal = toInternalMessage(redactText(internalMessage || safeExternal));

    super(safeExternal, cause === undefined ? undefined : { cause });
    this.name = "ChekrError";
    this.code = code;
    this.origin = origin;
    this.severity = severity;
    this.category = category;
    this.internalMessage = safeInternal;
    this.externalMessage = safeExternal;
    this.fixMessage = fixMessage !== undefined ? toFixMessage(redactText(fixMessage)) : undefined;
    this.context =
      context !== undefined ? (redactSensitive(context) as ErrorContextBag) : undefined;
    this.exitCode = exitCode;
  }
}

export function isChekrError(error: unknown): error is ChekrError {
  return error instanceof ChekrError;
}

export interface CreateWarningInput {
  readonly code: ErrorCode;
  readonly origin?: ErrorOrigin;
  readonly severity?: Severity;
  readonly category?: ErrorCategory;
  readonly internalMessage?: string;
  readonly externalMessage: string;
  readonly fixMessage?: string;
  readonly context?: ErrorContextBag;
  readonly checker?: CheckerName;
  readonly file?: RelativePosixPath;
  readonly line?: LineNumber;
}

export function createWarning(input: CreateWarningInput): ChekrWarning {
  const {
    code,
    origin = "internal",
    severity = "warning",
    category = "diagnostic",
    internalMessage,
    externalMessage,
    fixMessage,
    context,
    checker,
    file,
    line,
  } = input;

  if (!isErrorCode(code)) {
    throw new TypeError(`Warning code "${String(code)}" must match {DOMAIN_PREFIX}-{NNN}`);
  }
  if (!VALID_ORIGINS.has(origin)) {
    throw new TypeError(`Warning origin "${String(origin)}" must be "internal" or "external"`);
  }

  const safeExternal = toExternalMessage(
    redactText(externalMessage || internalMessage || "Warning"),
  );
  const safeInternal = toInternalMessage(redactText(internalMessage || safeExternal));

  return Object.freeze({
    code,
    origin,
    severity: VALID_SEVERITIES.has(severity) ? severity : "warning",
    category,
    message: safeExternal,
    externalMessage: safeExternal,
    internalMessage: safeInternal,
    ...(fixMessage !== undefined ? { fixMessage: toFixMessage(redactText(fixMessage)) } : {}),
    ...(checker !== undefined ? { checker } : {}),
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(context !== undefined ? { context: redactSensitive(context) as ErrorContextBag } : {}),
  });
}

export function ok<TValue>(value: TValue): Result<TValue, never> {
  return Object.freeze({ ok: true as const, value });
}

export function err<TError>(error: TError): Result<never, TError> {
  return Object.freeze({ ok: false as const, error });
}

export function flattenCauseChain(error: unknown): readonly CauseChainEntry[] {
  const chain: CauseChainEntry[] = [];
  let cursor: unknown = error;
  const visited = new Set<unknown>();
  while (cursor !== undefined && cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    if (cursor instanceof ChekrError) {
      chain.push(`${cursor.code}: ${cursor.internalMessage}`);
    } else if (cursor instanceof Error) {
      chain.push(`${cursor.name}: ${redactText(cursor.message)}`);
    } else {
      chain.push(redactText(String(cursor)));
    }
    cursor = cursor instanceof Error ? cursor.cause : undefined;
  }
  return chain;
}

export interface SerializeErrorOptions {
  readonly includeInternal?: boolean;
  readonly checker?: CheckerName;
}

export function serializeError(
  error: unknown,
  options: SerializeErrorOptions = {},
): SerializedError {
  const { includeInternal = false, checker } = options;

  if (error instanceof ChekrError) {
    const ctxChecker =
      error.context !== undefined && typeof error.context["checker"] === "string"
        ? (error.context["checker"] as CheckerName)
        : undefined;
    const resolvedChecker = checker ?? ctxChecker;

    return {
      code: error.code,
      origin: error.origin,
      severity: error.severity,
      category: error.category,
      message: error.externalMessage,
      externalMessage: error.externalMessage,
      ...(error.fixMessage !== undefined ? { fixMessage: error.fixMessage } : {}),
      ...(resolvedChecker !== undefined ? { checker: resolvedChecker } : {}),
      ...(error.context !== undefined ? { context: error.context } : {}),
      ...(includeInternal
        ? {
            internalMessage: error.internalMessage,
            causeChain: flattenCauseChain(error),
            ...(error.stack !== undefined
              ? { stack: redactText(error.stack) as StackTraceText }
              : {}),
          }
        : {}),
    };
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const safeMessage = toExternalMessage(redactText(rawMessage || "Unknown error"));
  return {
    code: "RUN-001" as ErrorCode,
    origin: checker !== undefined ? "external" : "internal",
    severity: "error",
    category: checker !== undefined ? "execution" : "internal",
    message: safeMessage,
    externalMessage: safeMessage,
    ...(checker !== undefined ? { checker } : {}),
    ...(includeInternal
      ? {
          internalMessage: toInternalMessage(safeMessage),
          causeChain: flattenCauseChain(error),
          ...(error instanceof Error && error.stack !== undefined
            ? { stack: redactText(error.stack) as StackTraceText }
            : {}),
        }
      : {}),
  };
}

export function aggregateErrors(
  errors: readonly (SerializedError | ChekrError | unknown)[],
  options: { readonly includeInternal?: boolean } = {},
): readonly SerializedError[] {
  const includeInternal = options.includeInternal === true;
  return errors.map((entry): SerializedError => {
    if (
      entry !== null &&
      typeof entry === "object" &&
      !(entry instanceof Error) &&
      "code" in entry &&
      typeof (entry as { code?: unknown }).code === "string"
    ) {
      const record = entry as SerializedError;
      if (!includeInternal) {
        const {
          internalMessage: _internal,
          stack: _stack,
          causeChain: _chain,
          ...externalView
        } = record;
        return externalView;
      }
      return record;
    }
    return serializeError(entry, { includeInternal });
  });
}

export function aggregateWarnings(
  warnings: readonly ChekrWarning[],
  options: { readonly includeInternal?: boolean } = {},
): readonly ChekrWarning[] {
  const includeInternal = options.includeInternal === true;
  if (includeInternal) return [...warnings];
  return warnings.map((entry) => {
    const { internalMessage: _internal, ...externalView } = entry;
    return externalView;
  });
}
