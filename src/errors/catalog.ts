import {
  type CheckerName,
  type ChekrWarning,
  type ErrorCatalogEntry,
  type ErrorCode,
  type OverrideSpecificity,
  toErrorCode,
  toExternalMessage,
  toFixMessage,
  toInternalMessage,
} from "../types/index.ts";
import { ChekrError, createWarning } from "./core.ts";

function catalogEntry(
  origin: "internal" | "external",
  category: ErrorCatalogEntry["category"],
  exitCode: ErrorCatalogEntry["exitCode"],
  summary: string,
): ErrorCatalogEntry {
  return Object.freeze({
    origin,
    category,
    exitCode,
    summary: toExternalMessage(summary),
  });
}

export const ERROR_CATALOG = Object.freeze({
  "CLI-001": catalogEntry("external", "usage", 2, "Invalid CLI usage or flag"),
  "CLI-002": catalogEntry("external", "usage", 2, "Unknown CLI command"),
  "CLI-003": catalogEntry("external", "usage", 2, "Invalid CLI --param syntax or value"),
  "CLI-004": catalogEntry("external", "usage", 2, "Init scaffold conflict or write failure"),
  "CLI-005": catalogEntry("external", "usage", 130, "Run cancelled by signal"),

  "CFG-001": catalogEntry("external", "config", 2, "Failed to load configuration file"),
  "CFG-002": catalogEntry("external", "config", 2, "Invalid configuration schema"),
  "CFG-003": catalogEntry(
    "external",
    "config",
    2,
    "Unknown target, profile, invocation, or checker reference",
  ),

  "CTR-001": catalogEntry("external", "contract", 2, "Invalid checker descriptor contract"),
  "CTR-002": catalogEntry("external", "contract", 2, "Invalid or unknown checker parameter"),
  "CTR-003": catalogEntry("external", "contract", 2, "Registration key and checker name mismatch"),

  "OVR-001": catalogEntry(
    "external",
    "override",
    2,
    "Duplicate additive contribution at same specificity",
  ),
  "OVR-002": catalogEntry(
    "external",
    "override",
    2,
    "Same-specificity field collision between override layers",
  ),
  "OVR-003": catalogEntry(
    "external",
    "override",
    2,
    "Override references unknown field or undeclared key",
  ),
  "OVR-004": catalogEntry(
    "external",
    "override",
    0,
    "Stale override targeting absent/disabled key ignored",
  ),
  "OVR-005": catalogEntry(
    "external",
    "override",
    2,
    "Secret value or sensitive key rejected in configuration/override",
  ),

  "LDR-001": catalogEntry("external", "loader", 2, "Failed to load checker module"),
  "LDR-002": catalogEntry("external", "loader", 2, "Missing default export in checker module"),
  "TSL-001": catalogEntry("internal", "loader", 2, "TypeScript checker transpilation failed"),
  "TSL-002": catalogEntry(
    "external",
    "loader",
    2,
    "Unsupported non-erasable TypeScript syntax on Node runtime",
  ),
  "TSL-003": catalogEntry(
    "internal",
    "loader",
    0,
    "TypeScript checker loaded via fallback type-stripping cache",
  ),

  "TGT-001": catalogEntry("external", "target", 2, "Invalid target root, path traversal, or mode"),
  "TGT-002": catalogEntry(
    "external",
    "target",
    2,
    "Git target resolution failed or outside Git repository",
  ),

  "RUN-001": catalogEntry(
    "external",
    "execution",
    1,
    "Checker threw an unhandled exception during run",
  ),
  "RUN-002": catalogEntry(
    "external",
    "execution",
    1,
    "Checker returned a malformed result payload",
  ),
  "RUN-003": catalogEntry("external", "execution", 1, "Checker dispose hook failed"),
  "RUN-004": catalogEntry(
    "internal",
    "execution",
    1,
    "Worker thread or subprocess exited unexpectedly",
  ),
  "RUN-005": catalogEntry(
    "external",
    "execution",
    1,
    "Parent prepare hook failed; dependent children skipped",
  ),

  "SUP-101": catalogEntry("external", "suppression", 0, "Missing @chekr-ignore selector"),
  "SUP-102": catalogEntry(
    "external",
    "suppression",
    0,
    "Empty or invalid @chekr-ignore selector token",
  ),
  "SUP-103": catalogEntry(
    "external",
    "suppression",
    0,
    "Ambiguous space-separated @chekr-ignore selectors",
  ),
  "SUP-104": catalogEntry("external", "suppression", 0, "Unsupported @chekr-ignore separator"),
  "SUP-105": catalogEntry(
    "external",
    "suppression",
    0,
    "Unsupported legacy block ignore directive",
  ),

  "CAC-001": catalogEntry("internal", "cache", 0, "Cache read or write skipped due to I/O error"),
  "VIO-001": catalogEntry(
    "external",
    "violation",
    1,
    "One or more checker violations detected in target code",
  ),
} as const satisfies Record<string, ErrorCatalogEntry>);

export type CatalogErrorCode = keyof typeof ERROR_CATALOG;

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function code(id: CatalogErrorCode): ErrorCode {
  return toErrorCode(id);
}

export function usageError(
  message: string,
  fixMessage = "Run `chekr --help` to see valid commands and options.",
): ChekrError {
  return new ChekrError({
    code: code("CLI-001"),
    origin: "external",
    category: "usage",
    internalMessage: toInternalMessage(message),
    externalMessage: toExternalMessage(message),
    fixMessage: toFixMessage(fixMessage),
    exitCode: 2,
  });
}

export function unknownCommandError(command: string): ChekrError {
  return new ChekrError({
    code: code("CLI-002"),
    origin: "external",
    category: "usage",
    internalMessage: toInternalMessage(`Unknown command "${command}"`),
    externalMessage: toExternalMessage(`Unknown command "${command}".`),
    fixMessage: toFixMessage("Use one of: run, list, validate, init (or run `chekr --help`)."),
    context: { command },
    exitCode: 2,
  });
}

export function invalidParamCliError(
  detail: string,
  opts: { readonly checker?: string; readonly cause?: unknown } = {},
): ChekrError {
  return new ChekrError({
    code: code("CLI-003"),
    origin: "external",
    category: "usage",
    internalMessage: toInternalMessage(
      opts.cause !== undefined ? `${detail}: ${errMsg(opts.cause)}` : detail,
    ),
    externalMessage: toExternalMessage(detail),
    fixMessage: toFixMessage(
      "Pass parameters as `--param <checker>.<param>=<value>` matching the declared parameter type.",
    ),
    ...(opts.checker !== undefined ? { context: { checker: opts.checker } } : {}),
    exitCode: 2,
    ...(opts.cause !== undefined ? { cause: opts.cause } : {}),
  });
}

export function initConflictError(
  detail: string,
  opts: { readonly cause?: unknown } = {},
): ChekrError {
  return new ChekrError({
    code: code("CLI-004"),
    origin: "external",
    category: "usage",
    internalMessage: toInternalMessage(
      opts.cause !== undefined ? `${detail}: ${errMsg(opts.cause)}` : detail,
    ),
    externalMessage: toExternalMessage(detail),
    fixMessage: toFixMessage(
      "Pass `--force` to overwrite existing scaffold files, or choose a different path via `--config`.",
    ),
    exitCode: 2,
    ...(opts.cause !== undefined ? { cause: opts.cause } : {}),
  });
}

export function configLoadError(configPath: string, cause: unknown): ChekrError {
  return new ChekrError({
    code: code("CFG-001"),
    origin: "external",
    category: "config",
    internalMessage: toInternalMessage(`Failed to load config at ${configPath}: ${errMsg(cause)}`),
    externalMessage: toExternalMessage(`Failed to load configuration file: ${errMsg(cause)}`),
    fixMessage: toFixMessage(
      "Ensure the config file exists, has valid ESM JS/TS syntax, and default-exports `defineConfig(...)`.",
    ),
    context: { file: configPath },
    exitCode: 2,
    cause,
  });
}

export function configSchemaError(
  detail: string,
  opts: { readonly field?: string; readonly cause?: unknown } = {},
): ChekrError {
  return new ChekrError({
    code: code("CFG-002"),
    origin: "external",
    category: "config",
    internalMessage: toInternalMessage(detail),
    externalMessage: toExternalMessage(detail),
    fixMessage: toFixMessage(
      "Check `docs/CONFIG.md` and run `chekr validate` to verify your configuration schema.",
    ),
    ...(opts.field !== undefined ? { context: { field: opts.field } } : {}),
    exitCode: 2,
    ...(opts.cause !== undefined ? { cause: opts.cause } : {}),
  });
}

export function unknownReferenceError(kind: string, name: string, location?: string): ChekrError {
  const detail =
    location !== undefined
      ? `Unknown ${kind} "${name}" referenced at ${location}`
      : `Unknown ${kind} "${name}"`;
  return new ChekrError({
    code: code("CFG-003"),
    origin: "external",
    category: "config",
    internalMessage: toInternalMessage(detail),
    externalMessage: toExternalMessage(detail),
    fixMessage: toFixMessage(
      `Declare "${name}" in your configuration or remove the invalid reference.`,
    ),
    context: { kind, name, ...(location !== undefined ? { location } : {}) },
    exitCode: 2,
  });
}

export function contractValidationError(
  detail: string,
  opts: { readonly path?: string; readonly cause?: unknown } = {},
): ChekrError {
  return new ChekrError({
    code: code("CTR-001"),
    origin: "external",
    category: "contract",
    internalMessage: toInternalMessage(detail),
    externalMessage: toExternalMessage(detail),
    fixMessage: toFixMessage(
      "Verify your `defineChecker(...)` descriptor matches `docs/RULE_AUTHORING.md`.",
    ),
    ...(opts.path !== undefined ? { context: { path: opts.path } } : {}),
    exitCode: 2,
    ...(opts.cause !== undefined ? { cause: opts.cause } : {}),
  });
}

export function parameterValidationError(
  checkerName: string,
  detail: string,
  opts: { readonly cause?: unknown } = {},
): ChekrError {
  const msg = `Invalid parameters for checker "${checkerName}": ${detail}`;
  return new ChekrError({
    code: code("CTR-002"),
    origin: "external",
    category: "contract",
    internalMessage: toInternalMessage(msg),
    externalMessage: toExternalMessage(msg),
    fixMessage: toFixMessage(
      `Inspect declared parameters with \`chekr list\` and update params for "${checkerName}".`,
    ),
    context: { checker: checkerName },
    exitCode: 2,
    ...(opts.cause !== undefined ? { cause: opts.cause } : {}),
  });
}

export function checkerNameMismatchError(
  registrationName: string,
  moduleName: string,
  modulePath: string,
): ChekrError {
  return new ChekrError({
    code: code("CTR-003"),
    origin: "external",
    category: "contract",
    internalMessage: toInternalMessage(
      `Checker registration "${registrationName}" at ${modulePath} exported name "${moduleName}"`,
    ),
    externalMessage: toExternalMessage(
      `Checker registration "${registrationName}" does not match module name "${moduleName}".`,
    ),
    fixMessage: toFixMessage(
      `Rename the config key to "${moduleName}" or update \`name\` inside the checker module to "${registrationName}".`,
    ),
    context: { checker: registrationName, moduleName, file: modulePath },
    exitCode: 2,
  });
}

export function duplicateContributionError(
  key: string,
  specificity: OverrideSpecificity,
  existingLayer: string,
  incomingLayer: string,
): ChekrError {
  return new ChekrError({
    code: code("OVR-001"),
    origin: "external",
    category: "override",
    internalMessage: toInternalMessage(
      `Duplicate additive key "${key}" at specificity ${specificity} between "${existingLayer}" and "${incomingLayer}"`,
    ),
    externalMessage: toExternalMessage(
      `Duplicate definition for "${key}" at equal specificity (${specificity}) between "${existingLayer}" and "${incomingLayer}".`,
    ),
    fixMessage: toFixMessage(
      "Remove the duplicate definition or move one declaration into a higher-specificity override layer.",
    ),
    context: { key, specificity, layerA: existingLayer, layerB: incomingLayer },
    exitCode: 2,
  });
}

export function overrideCollisionError(
  scope: string,
  field: string,
  specificity: OverrideSpecificity,
  ownerLayer: string,
  incomingLayer: string,
): ChekrError {
  return new ChekrError({
    code: code("OVR-002"),
    origin: "external",
    category: "override",
    internalMessage: toInternalMessage(
      `Ambiguous override on "${scope}.${field}" at specificity ${specificity}: both "${ownerLayer}" and "${incomingLayer}" set this field`,
    ),
    externalMessage: toExternalMessage(
      `Override conflict on "${scope}.${field}" at equal specificity (${specificity}) between "${ownerLayer}" and "${incomingLayer}".`,
    ),
    fixMessage: toFixMessage(
      `Remove one of the duplicate overrides on "${field}" or move the intended winner to a higher-specificity layer (e.g. invocation or CLI).`,
    ),
    context: { scope, field, specificity, layerA: ownerLayer, layerB: incomingLayer },
    exitCode: 2,
  });
}

export function unknownOverrideFieldError(
  scope: string,
  field: string,
  layerName: string,
): ChekrError {
  return new ChekrError({
    code: code("OVR-003"),
    origin: "external",
    category: "override",
    internalMessage: toInternalMessage(
      `Layer "${layerName}" attempted to override undeclared field "${field}" on "${scope}"`,
    ),
    externalMessage: toExternalMessage(
      `Override layer "${layerName}" sets unknown field "${field}" for "${scope}".`,
    ),
    fixMessage: toFixMessage(
      `Declare "${field}" in the contract/parameter schema or remove it from "${layerName}".`,
    ),
    context: { scope, field, layer: layerName },
    exitCode: 2,
  });
}

export function staleOverrideWarning(
  scope: string,
  targetKey: string,
  layerName: string,
): ChekrWarning {
  return createWarning({
    code: code("OVR-004"),
    origin: "external",
    severity: "warning",
    category: "override",
    internalMessage: `Override in layer "${layerName}" targeted absent/disabled "${targetKey}" under "${scope}" and was dropped`,
    externalMessage: `Ignored stale override for "${targetKey}" from "${layerName}" because the target is absent or disabled.`,
    fixMessage: `Remove the stale "${targetKey}" override from "${layerName}" if it is no longer needed.`,
    context: { scope, targetKey, layer: layerName },
  });
}

export function secretInSettingsError(scope: string, field: string, layerName: string): ChekrError {
  return new ChekrError({
    code: code("OVR-005"),
    origin: "external",
    category: "override",
    internalMessage: toInternalMessage(
      `Rejected secret-like setting "${scope}.${field}" from layer "${layerName}"`,
    ),
    externalMessage: toExternalMessage(
      `Secrets are not permitted in settings/overrides ("${scope}.${field}" in "${layerName}").`,
    ),
    fixMessage: toFixMessage(
      "Store credentials in environment variables or a secret manager, and pass only a non-secret reference name in config.",
    ),
    context: { scope, field, layer: layerName },
    exitCode: 2,
  });
}

export function checkerLoadError(
  checkerName: string,
  modulePath: string,
  cause: unknown,
): ChekrError {
  return new ChekrError({
    code: code("LDR-001"),
    origin: "external",
    category: "loader",
    internalMessage: toInternalMessage(
      `Failed to load checker "${checkerName}" at ${modulePath}: ${errMsg(cause)}`,
    ),
    externalMessage: toExternalMessage(
      `Failed to load checker "${checkerName}" (${modulePath}): ${errMsg(cause)}`,
    ),
    fixMessage: toFixMessage(
      "Verify the module path exists, has valid ESM/TS syntax, and all imported dependencies are installed.",
    ),
    context: { checker: checkerName, file: modulePath },
    exitCode: 2,
    cause,
  });
}

export function missingDefaultExportError(modulePath: string): ChekrError {
  return new ChekrError({
    code: code("LDR-002"),
    origin: "external",
    category: "loader",
    internalMessage: toInternalMessage(`Checker module ${modulePath} has no default export`),
    externalMessage: toExternalMessage(
      `Checker module "${modulePath}" must default-export \`defineChecker(...)\`.`,
    ),
    fixMessage: toFixMessage(
      "Add `export default defineChecker({ ... });` to the checker entry module.",
    ),
    context: { file: modulePath },
    exitCode: 2,
  });
}

export function tsTranspileError(filePath: string, cause: unknown): ChekrError {
  return new ChekrError({
    code: code("TSL-001"),
    origin: "internal",
    category: "loader",
    internalMessage: toInternalMessage(
      `TypeScript transpilation failed for ${filePath}: ${errMsg(cause)}`,
    ),
    externalMessage: toExternalMessage(
      `Failed to load TypeScript module "${filePath}": ${errMsg(cause)}`,
    ),
    fixMessage: toFixMessage(
      "Run CHEKR with Bun or Node.js 22.6+, or check that the TypeScript file has valid syntax.",
    ),
    context: { file: filePath },
    exitCode: 2,
    cause,
  });
}

export function tsUnsupportedSyntaxError(filePath: string, construct: string): ChekrError {
  return new ChekrError({
    code: code("TSL-002"),
    origin: "external",
    category: "loader",
    internalMessage: toInternalMessage(
      `Unsupported non-erasable TypeScript syntax "${construct}" in ${filePath} under fallback stripper`,
    ),
    externalMessage: toExternalMessage(
      `TypeScript module "${filePath}" uses non-erasable syntax (${construct}) not supported by Node's fallback type stripper.`,
    ),
    fixMessage: toFixMessage(
      "Replace `enum`/`namespace`/parameter properties with `as const` objects and erasable types, or run under Bun / Node 22.18+.",
    ),
    context: { file: filePath, construct },
    exitCode: 2,
  });
}

export function targetConfigError(
  detail: string,
  opts: { readonly target?: string; readonly cause?: unknown } = {},
): ChekrError {
  return new ChekrError({
    code: code("TGT-001"),
    origin: "external",
    category: "target",
    internalMessage: toInternalMessage(detail),
    externalMessage: toExternalMessage(detail),
    fixMessage: toFixMessage(
      "Check target root, paths, and mode (`full`, `changed`, or `staged`) in `chekr.config.ts` / `chekr.config.js`.",
    ),
    ...(opts.target !== undefined ? { context: { target: opts.target } } : {}),
    exitCode: 2,
    ...(opts.cause !== undefined ? { cause: opts.cause } : {}),
  });
}

export function gitTargetError(mode: string, root: string, cause?: unknown): ChekrError {
  return new ChekrError({
    code: code("TGT-002"),
    origin: "external",
    category: "target",
    internalMessage: toInternalMessage(
      `Git "${mode}" resolution failed at ${root}: ${cause !== undefined ? errMsg(cause) : "not a git work tree"}`,
    ),
    externalMessage: toExternalMessage(
      `Cannot resolve "${mode}" target outside a valid Git work tree.`,
    ),
    fixMessage: toFixMessage("Run inside a Git repository or switch the target mode to `full`."),
    context: { mode },
    exitCode: 2,
    ...(cause !== undefined ? { cause } : {}),
  });
}

export function checkerRuntimeError(checkerName: CheckerName, cause: unknown): ChekrError {
  const isMalformed =
    cause instanceof TypeError && /checker result|issue|occurrence|diagnostic/i.test(cause.message);
  return new ChekrError({
    code: code(isMalformed ? "RUN-002" : "RUN-001"),
    origin: "external",
    category: "execution",
    internalMessage: toInternalMessage(`Checker "${checkerName}" failed: ${errMsg(cause)}`),
    externalMessage: toExternalMessage(
      isMalformed
        ? `Checker "${checkerName}" returned a malformed result: ${errMsg(cause)}`
        : `Checker "${checkerName}" threw an unhandled error: ${errMsg(cause)}`,
    ),
    fixMessage: toFixMessage(
      isMalformed
        ? "Return `{ issues: [...] }` where every issue conforms to `docs/RULE_AUTHORING.md`."
        : `Inspect the implementation of checker "${checkerName}" and handle edge cases (e.g. deleted/unreadable files).`,
    ),
    context: { checker: checkerName },
    exitCode: 1,
    cause,
  });
}

export function checkerDisposeError(checkerName: CheckerName, cause: unknown): ChekrError {
  return new ChekrError({
    code: code("RUN-003"),
    origin: "external",
    category: "execution",
    internalMessage: toInternalMessage(`Checker "${checkerName}" dispose failed: ${errMsg(cause)}`),
    externalMessage: toExternalMessage(
      `Checker "${checkerName}" failed during cleanup (dispose): ${errMsg(cause)}`,
    ),
    fixMessage: toFixMessage(
      `Guard against undefined \`prepared\` state inside \`dispose(prepared)\` in "${checkerName}".`,
    ),
    context: { checker: checkerName },
    exitCode: 1,
    cause,
  });
}

export function workerCrashError(
  checkerName: CheckerName,
  workerKind: "worker" | "process",
  detail: string,
  cause?: unknown,
): ChekrError {
  return new ChekrError({
    code: code("RUN-004"),
    origin: "internal",
    category: "execution",
    internalMessage: toInternalMessage(
      `${workerKind} executing "${checkerName}" crashed: ${detail}`,
    ),
    externalMessage: toExternalMessage(
      `Execution ${workerKind} for "${checkerName}" terminated unexpectedly: ${detail}`,
    ),
    fixMessage: toFixMessage(
      "Re-run with `--isolation inline` to inspect full stack diagnostics, or check for OOM/process.exit() in the checker.",
    ),
    context: { checker: checkerName, workerKind },
    exitCode: 1,
    ...(cause !== undefined ? { cause } : {}),
  });
}

export function parentPrepareError(parentName: CheckerName, cause: unknown): ChekrError {
  return new ChekrError({
    code: code("RUN-005"),
    origin: "external",
    category: "execution",
    internalMessage: toInternalMessage(
      `Parent checker "${parentName}" prepare() failed: ${errMsg(cause)}`,
    ),
    externalMessage: toExternalMessage(
      `Parent checker "${parentName}" failed in prepare(): ${errMsg(cause)}; dependent children were skipped.`,
    ),
    fixMessage: toFixMessage(
      `Fix the \`prepare()\` hook in "${parentName}" so shared state initializes cleanly.`,
    ),
    context: { checker: parentName },
    exitCode: 1,
    cause,
  });
}

export function cacheIoWarning(
  checkerName: CheckerName,
  operation: "read" | "write",
  cause: unknown,
): ChekrWarning {
  return createWarning({
    code: code("CAC-001"),
    origin: "internal",
    severity: "warning",
    category: "cache",
    checker: checkerName,
    internalMessage: `Cache ${operation} failed for "${checkerName}": ${errMsg(cause)}`,
    externalMessage: `Checker cache ${operation} was skipped for "${checkerName}"; execution continued without cache.`,
    fixMessage: "Ensure `.chekr-cache/` is writable or delete corrupted cache entries.",
  });
}
