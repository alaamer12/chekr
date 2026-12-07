import { ChekrError, createWarning } from "./core.js";

export const ERROR_CATALOG = Object.freeze({
  "CLI-001": { origin: "external", category: "usage", exitCode: 2, summary: "Invalid CLI usage or flag" },
  "CLI-002": { origin: "external", category: "usage", exitCode: 2, summary: "Unknown CLI command" },
  "CLI-003": { origin: "external", category: "usage", exitCode: 2, summary: "Invalid CLI --param syntax or value" },
  "CLI-004": { origin: "external", category: "usage", exitCode: 2, summary: "Init scaffold conflict or write failure" },
  "CLI-005": { origin: "external", category: "usage", exitCode: 130, summary: "Run cancelled by signal" },

  "CFG-001": { origin: "external", category: "config", exitCode: 2, summary: "Failed to load configuration file" },
  "CFG-002": { origin: "external", category: "config", exitCode: 2, summary: "Invalid configuration schema" },
  "CFG-003": { origin: "external", category: "config", exitCode: 2, summary: "Unknown target, profile, invocation, or checker reference" },

  "CTR-001": { origin: "external", category: "contract", exitCode: 2, summary: "Invalid checker descriptor contract" },
  "CTR-002": { origin: "external", category: "contract", exitCode: 2, summary: "Invalid or unknown checker parameter" },
  "CTR-003": { origin: "external", category: "contract", exitCode: 2, summary: "Registration key and checker name mismatch" },

  "OVR-001": { origin: "external", category: "override", exitCode: 2, summary: "Duplicate additive contribution at same specificity" },
  "OVR-002": { origin: "external", category: "override", exitCode: 2, summary: "Same-specificity field collision between override layers" },
  "OVR-003": { origin: "external", category: "override", exitCode: 2, summary: "Override references unknown field or undeclared key" },
  "OVR-004": { origin: "external", category: "override", exitCode: 0, summary: "Stale override targeting absent/disabled key ignored" },
  "OVR-005": { origin: "external", category: "override", exitCode: 2, summary: "Secret value or sensitive key rejected in configuration/override" },

  "LDR-001": { origin: "external", category: "loader", exitCode: 2, summary: "Failed to load checker module" },
  "LDR-002": { origin: "external", category: "loader", exitCode: 2, summary: "Missing default export in checker module" },
  "TSL-001": { origin: "internal", category: "loader", exitCode: 2, summary: "TypeScript checker transpilation failed" },
  "TSL-002": { origin: "external", category: "loader", exitCode: 2, summary: "Unsupported non-erasable TypeScript syntax on Node runtime" },
  "TSL-003": { origin: "internal", category: "loader", exitCode: 0, summary: "TypeScript checker loaded via fallback type-stripping cache" },

  "TGT-001": { origin: "external", category: "target", exitCode: 2, summary: "Invalid target root, path traversal, or mode" },
  "TGT-002": { origin: "external", category: "target", exitCode: 2, summary: "Git target resolution failed or outside Git repository" },

  "RUN-001": { origin: "external", category: "execution", exitCode: 1, summary: "Checker threw an unhandled exception during run" },
  "RUN-002": { origin: "external", category: "execution", exitCode: 1, summary: "Checker returned a malformed result payload" },
  "RUN-003": { origin: "external", category: "execution", exitCode: 1, summary: "Checker dispose hook failed" },
  "RUN-004": { origin: "internal", category: "execution", exitCode: 1, summary: "Worker thread or subprocess exited unexpectedly" },
  "RUN-005": { origin: "external", category: "execution", exitCode: 1, summary: "Parent prepare hook failed; dependent children skipped" },

  "SUP-101": { origin: "external", category: "suppression", exitCode: 0, summary: "Missing @chekr-ignore selector" },
  "SUP-102": { origin: "external", category: "suppression", exitCode: 0, summary: "Empty or invalid @chekr-ignore selector token" },
  "SUP-103": { origin: "external", category: "suppression", exitCode: 0, summary: "Ambiguous space-separated @chekr-ignore selectors" },
  "SUP-104": { origin: "external", category: "suppression", exitCode: 0, summary: "Unsupported @chekr-ignore separator" },
  "SUP-105": { origin: "external", category: "suppression", exitCode: 0, summary: "Unsupported legacy block ignore directive" },

  "CAC-001": { origin: "internal", category: "cache", exitCode: 0, summary: "Cache read or write skipped due to I/O error" },
  "VIO-001": { origin: "external", category: "violation", exitCode: 1, summary: "One or more checker violations detected in target code" },
});

function errMsg(error) {
  return error instanceof Error ? error.message : String(error);
}

export function usageError(message, fixMessage = "Run `chekr --help` to see valid commands and options.") {
  return new ChekrError({
    code: "CLI-001",
    origin: "external",
    category: "usage",
    internalMessage: message,
    externalMessage: message,
    fixMessage,
    exitCode: 2,
  });
}

export function unknownCommandError(command) {
  return new ChekrError({
    code: "CLI-002",
    origin: "external",
    category: "usage",
    internalMessage: `Unknown command "${command}"`,
    externalMessage: `Unknown command "${command}".`,
    fixMessage: "Use one of: run, list, validate, init (or run `chekr --help`).",
    context: { command },
    exitCode: 2,
  });
}

export function invalidParamCliError(detail, { checker, cause } = {}) {
  return new ChekrError({
    code: "CLI-003",
    origin: "external",
    category: "usage",
    internalMessage: cause ? `${detail}: ${errMsg(cause)}` : detail,
    externalMessage: detail,
    fixMessage: "Pass parameters as `--param <checker>.<param>=<value>` matching the declared parameter type.",
    context: checker ? { checker } : undefined,
    exitCode: 2,
    cause,
  });
}

export function initConflictError(detail, { cause } = {}) {
  return new ChekrError({
    code: "CLI-004",
    origin: "external",
    category: "usage",
    internalMessage: cause ? `${detail}: ${errMsg(cause)}` : detail,
    externalMessage: detail,
    fixMessage: "Pass `--force` to overwrite existing scaffold files, or choose a different path via `--config`.",
    exitCode: 2,
    cause,
  });
}

export function configLoadError(configPath, cause) {
  return new ChekrError({
    code: "CFG-001",
    origin: "external",
    category: "config",
    internalMessage: `Failed to load config at ${configPath}: ${errMsg(cause)}`,
    externalMessage: `Failed to load configuration file: ${errMsg(cause)}`,
    fixMessage: "Ensure the config file exists, has valid ESM JS/TS syntax, and default-exports `defineConfig(...)`.",
    context: { file: configPath },
    exitCode: 2,
    cause,
  });
}

export function configSchemaError(detail, { field, cause } = {}) {
  return new ChekrError({
    code: "CFG-002",
    origin: "external",
    category: "config",
    internalMessage: detail,
    externalMessage: detail,
    fixMessage: "Check `docs/CONFIG.md` and run `chekr validate` to verify your configuration schema.",
    context: field ? { field } : undefined,
    exitCode: 2,
    cause,
  });
}

export function unknownReferenceError(kind, name, location) {
  const detail = location
    ? `Unknown ${kind} "${name}" referenced at ${location}`
    : `Unknown ${kind} "${name}"`;
  return new ChekrError({
    code: "CFG-003",
    origin: "external",
    category: "config",
    internalMessage: detail,
    externalMessage: detail,
    fixMessage: `Declare "${name}" in your configuration or remove the invalid reference.`,
    context: { kind, name, ...(location ? { location } : {}) },
    exitCode: 2,
  });
}

export function contractValidationError(detail, { path, cause } = {}) {
  return new ChekrError({
    code: "CTR-001",
    origin: "external",
    category: "contract",
    internalMessage: detail,
    externalMessage: detail,
    fixMessage: "Verify your `defineChecker(...)` descriptor matches `docs/RULE_AUTHORING.md`.",
    context: path ? { path } : undefined,
    exitCode: 2,
    cause,
  });
}

export function parameterValidationError(checkerName, detail, { cause } = {}) {
  return new ChekrError({
    code: "CTR-002",
    origin: "external",
    category: "contract",
    internalMessage: `Invalid parameters for checker "${checkerName}": ${detail}`,
    externalMessage: `Invalid parameters for checker "${checkerName}": ${detail}`,
    fixMessage: `Inspect declared parameters with \`chekr list\` and update params for "${checkerName}".`,
    context: { checker: checkerName },
    exitCode: 2,
    cause,
  });
}

export function checkerNameMismatchError(registrationName, moduleName, modulePath) {
  return new ChekrError({
    code: "CTR-003",
    origin: "external",
    category: "contract",
    internalMessage: `Checker registration "${registrationName}" at ${modulePath} exported name "${moduleName}"`,
    externalMessage: `Checker registration "${registrationName}" does not match module name "${moduleName}".`,
    fixMessage: `Rename the config key to "${moduleName}" or update \`name\` inside the checker module to "${registrationName}".`,
    context: { checker: registrationName, moduleName, file: modulePath },
    exitCode: 2,
  });
}

export function duplicateContributionError(key, specificity, existingLayer, incomingLayer) {
  return new ChekrError({
    code: "OVR-001",
    origin: "external",
    category: "override",
    internalMessage: `Duplicate additive key "${key}" at specificity ${specificity} between "${existingLayer}" and "${incomingLayer}"`,
    externalMessage: `Duplicate definition for "${key}" at equal specificity (${specificity}) between "${existingLayer}" and "${incomingLayer}".`,
    fixMessage: "Remove the duplicate definition or move one declaration into a higher-specificity override layer.",
    context: { key, specificity, layerA: existingLayer, layerB: incomingLayer },
    exitCode: 2,
  });
}

export function overrideCollisionError(scope, field, specificity, ownerLayer, incomingLayer) {
  return new ChekrError({
    code: "OVR-002",
    origin: "external",
    category: "override",
    internalMessage: `Ambiguous override on "${scope}.${field}" at specificity ${specificity}: both "${ownerLayer}" and "${incomingLayer}" set this field`,
    externalMessage: `Override conflict on "${scope}.${field}" at equal specificity (${specificity}) between "${ownerLayer}" and "${incomingLayer}".`,
    fixMessage: `Remove one of the duplicate overrides on "${field}" or move the intended winner to a higher-specificity layer (e.g. invocation or CLI).`,
    context: { scope, field, specificity, layerA: ownerLayer, layerB: incomingLayer },
    exitCode: 2,
  });
}

export function unknownOverrideFieldError(scope, field, layerName) {
  return new ChekrError({
    code: "OVR-003",
    origin: "external",
    category: "override",
    internalMessage: `Layer "${layerName}" attempted to override undeclared field "${field}" on "${scope}"`,
    externalMessage: `Override layer "${layerName}" sets unknown field "${field}" for "${scope}".`,
    fixMessage: `Declare "${field}" in the contract/parameter schema or remove it from "${layerName}".`,
    context: { scope, field, layer: layerName },
    exitCode: 2,
  });
}

export function staleOverrideWarning(scope, targetKey, layerName) {
  return createWarning({
    code: "OVR-004",
    origin: "external",
    severity: "warning",
    category: "override",
    internalMessage: `Override in layer "${layerName}" targeted absent/disabled "${targetKey}" under "${scope}" and was dropped`,
    externalMessage: `Ignored stale override for "${targetKey}" from "${layerName}" because the target is absent or disabled.`,
    fixMessage: `Remove the stale "${targetKey}" override from "${layerName}" if it is no longer needed.`,
    context: { scope, targetKey, layer: layerName },
  });
}

export function secretInSettingsError(scope, field, layerName) {
  return new ChekrError({
    code: "OVR-005",
    origin: "external",
    category: "override",
    internalMessage: `Rejected secret-like setting "${scope}.${field}" from layer "${layerName}"`,
    externalMessage: `Secrets are not permitted in settings/overrides ("${scope}.${field}" in "${layerName}").`,
    fixMessage: "Store credentials in environment variables or a secret manager, and pass only a non-secret reference name in config.",
    context: { scope, field, layer: layerName },
    exitCode: 2,
  });
}

export function checkerLoadError(checkerName, modulePath, cause) {
  return new ChekrError({
    code: "LDR-001",
    origin: "external",
    category: "loader",
    internalMessage: `Failed to load checker "${checkerName}" at ${modulePath}: ${errMsg(cause)}`,
    externalMessage: `Failed to load checker "${checkerName}" (${modulePath}): ${errMsg(cause)}`,
    fixMessage: "Verify the module path exists, has valid ESM/TS syntax, and all imported dependencies are installed.",
    context: { checker: checkerName, file: modulePath },
    exitCode: 2,
    cause,
  });
}

export function missingDefaultExportError(modulePath) {
  return new ChekrError({
    code: "LDR-002",
    origin: "external",
    category: "loader",
    internalMessage: `Checker module ${modulePath} has no default export`,
    externalMessage: `Checker module "${modulePath}" must default-export \`defineChecker(...)\`.`,
    fixMessage: "Add `export default defineChecker({ ... });` to the checker entry module.",
    context: { file: modulePath },
    exitCode: 2,
  });
}

export function tsTranspileError(filePath, cause) {
  return new ChekrError({
    code: "TSL-001",
    origin: "internal",
    category: "loader",
    internalMessage: `TypeScript transpilation failed for ${filePath}: ${errMsg(cause)}`,
    externalMessage: `Failed to load TypeScript module "${filePath}": ${errMsg(cause)}`,
    fixMessage: "Run CHEKR with Bun or Node.js 22.6+, or check that the TypeScript file has valid syntax.",
    context: { file: filePath },
    exitCode: 2,
    cause,
  });
}

export function tsUnsupportedSyntaxError(filePath, construct) {
  return new ChekrError({
    code: "TSL-002",
    origin: "external",
    category: "loader",
    internalMessage: `Unsupported non-erasable TypeScript syntax "${construct}" in ${filePath} under fallback stripper`,
    externalMessage: `TypeScript module "${filePath}" uses non-erasable syntax (${construct}) not supported by Node's fallback type stripper.`,
    fixMessage: "Replace `enum`/`namespace`/parameter properties with `as const` objects and erasable types, or run under Bun / Node 22.18+.",
    context: { file: filePath, construct },
    exitCode: 2,
  });
}

export function targetConfigError(detail, { target, cause } = {}) {
  return new ChekrError({
    code: "TGT-001",
    origin: "external",
    category: "target",
    internalMessage: detail,
    externalMessage: detail,
    fixMessage: "Check target root, paths, and mode (`full`, `changed`, or `staged`) in `chekr.config.js`.",
    context: target ? { target } : undefined,
    exitCode: 2,
    cause,
  });
}

export function gitTargetError(mode, root, cause) {
  return new ChekrError({
    code: "TGT-002",
    origin: "external",
    category: "target",
    internalMessage: `Git "${mode}" resolution failed at ${root}: ${cause ? errMsg(cause) : "not a git work tree"}`,
    externalMessage: `Cannot resolve "${mode}" target outside a valid Git work tree.`,
    fixMessage: "Run inside a Git repository or switch the target mode to `full`.",
    context: { mode },
    exitCode: 2,
    cause,
  });
}

export function checkerRuntimeError(checkerName, cause) {
  const isMalformed =
    cause instanceof TypeError && /checker result|issue|occurrence|diagnostic/i.test(cause.message);
  return new ChekrError({
    code: isMalformed ? "RUN-002" : "RUN-001",
    origin: "external",
    category: "execution",
    internalMessage: `Checker "${checkerName}" failed: ${errMsg(cause)}`,
    externalMessage: isMalformed
      ? `Checker "${checkerName}" returned a malformed result: ${errMsg(cause)}`
      : `Checker "${checkerName}" threw an unhandled error: ${errMsg(cause)}`,
    fixMessage: isMalformed
      ? "Return `{ issues: [...] }` where every issue conforms to `docs/RULE_AUTHORING.md`."
      : `Inspect the implementation of checker "${checkerName}" and handle edge cases (e.g. deleted/unreadable files).`,
    context: { checker: checkerName },
    exitCode: 1,
    cause,
  });
}

export function checkerDisposeError(checkerName, cause) {
  return new ChekrError({
    code: "RUN-003",
    origin: "external",
    category: "execution",
    internalMessage: `Checker "${checkerName}" dispose failed: ${errMsg(cause)}`,
    externalMessage: `Checker "${checkerName}" failed during cleanup (dispose): ${errMsg(cause)}`,
    fixMessage: `Guard against undefined \`prepared\` state inside \`dispose(prepared)\` in "${checkerName}".`,
    context: { checker: checkerName },
    exitCode: 1,
    cause,
  });
}

export function workerCrashError(checkerName, workerKind, detail, cause) {
  return new ChekrError({
    code: "RUN-004",
    origin: "internal",
    category: "execution",
    internalMessage: `${workerKind} executing "${checkerName}" crashed: ${detail}`,
    externalMessage: `Execution ${workerKind} for "${checkerName}" terminated unexpectedly: ${detail}`,
    fixMessage: "Re-run with `--isolation inline` to inspect full stack diagnostics, or check for OOM/process.exit() in the checker.",
    context: { checker: checkerName, workerKind },
    exitCode: 1,
    cause,
  });
}

export function parentPrepareError(parentName, cause) {
  return new ChekrError({
    code: "RUN-005",
    origin: "external",
    category: "execution",
    internalMessage: `Parent checker "${parentName}" prepare() failed: ${errMsg(cause)}`,
    externalMessage: `Parent checker "${parentName}" failed in prepare(): ${errMsg(cause)}; dependent children were skipped.`,
    fixMessage: `Fix the \`prepare()\` hook in "${parentName}" so shared state initializes cleanly.`,
    context: { checker: parentName },
    exitCode: 1,
    cause,
  });
}

export function cacheIoWarning(checkerName, operation, cause) {
  return createWarning({
    code: "CAC-001",
    origin: "internal",
    severity: "warning",
    category: "cache",
    checker: checkerName,
    internalMessage: `Cache ${operation} failed for "${checkerName}": ${errMsg(cause)}`,
    externalMessage: `Checker cache ${operation} was skipped for "${checkerName}"; execution continued without cache.`,
    fixMessage: "Ensure `.chekr-cache/` is writable or delete corrupted cache entries.",
  });
}
