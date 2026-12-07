const VALID_ORIGINS = new Set(["internal", "external"]);
const VALID_SEVERITIES = new Set(["error", "warning", "info"]);
const CODE_PATTERN = /^[A-Z]{2,8}-\d{3}$/;

const SENSITIVE_KEY_PATTERN =
  /(?:^|[_.-])(secret|token|password|passwd|pwd|api[_-]?key|private[_-]?key|access[_-]?key|auth(?:orization)?|cookie|credential|session[_-]?id|bearer|client[_-]?secret|signing[_-]?key)(?:$|[_.-])/i;

const SENSITIVE_VALUE_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  /-----BEGIN\s+(?:RSA|EC|OPENSSH|PRIVATE)\s+KEY-----[\s\S]*?-----END[^-]+-----/g,
];

export function isSensitiveKey(key) {
  return typeof key === "string" && SENSITIVE_KEY_PATTERN.test(key);
}

export function containsSecretPattern(value) {
  if (typeof value !== "string") return false;
  return SENSITIVE_VALUE_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(value);
  });
}

export function redactText(text) {
  if (typeof text !== "string") return "";
  let sanitized = text;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    pattern.lastIndex = 0;
    sanitized = sanitized.replace(pattern, "[REDACTED]");
  }
  return sanitized;
}

export function redactSensitive(value, ancestors = new Set()) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactText(value);
  if (typeof value !== "object") return value;
  if (ancestors.has(value)) return "[Circular]";

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactSensitive(item, ancestors));
    }
    const clean = {};
    for (const [key, entry] of Object.entries(value)) {
      clean[key] = isSensitiveKey(key) ? "[REDACTED]" : redactSensitive(entry, ancestors);
    }
    return clean;
  } finally {
    ancestors.delete(value);
  }
}

export class ChekrError extends Error {
  constructor({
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
  }) {
    if (typeof code !== "string" || !CODE_PATTERN.test(code)) {
      throw new TypeError(`Error code "${code}" must match {DOMAIN_PREFIX}-{NNN} (e.g. CFG-001)`);
    }
    if (!VALID_ORIGINS.has(origin)) {
      throw new TypeError(`Error origin "${origin}" must be "internal" or "external"`);
    }
    if (!VALID_SEVERITIES.has(severity)) {
      throw new TypeError(`Error severity "${severity}" must be "error", "warning", or "info"`);
    }
    const safeExternal = redactText(externalMessage || internalMessage || "An error occurred.");
    const safeInternal = redactText(internalMessage || safeExternal);

    super(safeExternal, cause === undefined ? undefined : { cause });
    this.name = "ChekrError";
    this.code = code;
    this.origin = origin;
    this.severity = severity;
    this.category = category;
    this.internalMessage = safeInternal;
    this.externalMessage = safeExternal;
    this.fixMessage = fixMessage ? redactText(fixMessage) : undefined;
    this.context = context ? redactSensitive(context) : undefined;
    this.exitCode = exitCode;
  }
}

export function isChekrError(error) {
  return error instanceof ChekrError;
}

export function createWarning({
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
}) {
  if (typeof code !== "string" || !CODE_PATTERN.test(code)) {
    throw new TypeError(`Warning code "${code}" must match {DOMAIN_PREFIX}-{NNN}`);
  }
  if (!VALID_ORIGINS.has(origin)) {
    throw new TypeError(`Warning origin "${origin}" must be "internal" or "external"`);
  }
  const safeExternal = redactText(externalMessage || internalMessage || "Warning");
  const safeInternal = redactText(internalMessage || safeExternal);

  return Object.freeze({
    code,
    origin,
    severity: VALID_SEVERITIES.has(severity) ? severity : "warning",
    category,
    message: safeExternal,
    externalMessage: safeExternal,
    internalMessage: safeInternal,
    ...(fixMessage !== undefined ? { fixMessage: redactText(fixMessage) } : {}),
    ...(checker !== undefined ? { checker } : {}),
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(context !== undefined ? { context: redactSensitive(context) } : {}),
  });
}

export function ok(value) {
  return Object.freeze({ ok: true, value });
}

export function err(error) {
  return Object.freeze({ ok: false, error });
}

export function flattenCauseChain(error) {
  const chain = [];
  let cursor = error;
  const visited = new Set();
  while (cursor && !visited.has(cursor)) {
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

export function serializeError(error, { includeInternal = false, checker } = {}) {
  if (error instanceof ChekrError) {
    const base = {
      code: error.code,
      origin: error.origin,
      severity: error.severity,
      category: error.category,
      message: error.externalMessage,
      externalMessage: error.externalMessage,
      ...(error.fixMessage !== undefined ? { fixMessage: error.fixMessage } : {}),
      ...(checker !== undefined
        ? { checker }
        : error.context?.checker !== undefined
          ? { checker: error.context.checker }
          : {}),
      ...(error.context !== undefined ? { context: error.context } : {}),
    };
    if (includeInternal) {
      base.internalMessage = error.internalMessage;
      base.causeChain = flattenCauseChain(error);
      if (error.stack) base.stack = redactText(error.stack);
    }
    return base;
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const safeMessage = redactText(rawMessage);
  const base = {
    code: "RUN-001",
    origin: checker ? "external" : "internal",
    severity: "error",
    category: checker ? "execution" : "internal",
    message: safeMessage,
    externalMessage: safeMessage,
    ...(checker !== undefined ? { checker } : {}),
  };
  if (includeInternal) {
    base.internalMessage = safeMessage;
    base.causeChain = flattenCauseChain(error);
    if (error instanceof Error && error.stack) base.stack = redactText(error.stack);
  }
  return base;
}

export function aggregateErrors(errors, { includeInternal = false } = {}) {
  return errors.map((entry) => {
    if (entry && typeof entry === "object" && !(entry instanceof Error) && entry.code) {
      if (!includeInternal) {
        const { internalMessage, stack, causeChain, ...externalView } = entry;
        return externalView;
      }
      return entry;
    }
    return serializeError(entry, { includeInternal });
  });
}
