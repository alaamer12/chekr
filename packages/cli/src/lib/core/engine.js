import { logger as defaultLogger } from "../../cli/logger.js";
import { resolveStepSelector } from "../helpers/index.js";
import { loadConfig } from "./config/load-config.js";
import { resolveConfig } from "./config/resolve-config.js";
import { ConfigError } from "./config/validate-config.js";
import { loadChecks, resolveStepOrder } from "./loader.js";
import { report } from "./reporter/index.js";
import { runSteps } from "./runner.js";

/**
 * Run the chekr engine.
 * @param {Record<string, unknown>} [inputConfig]
 * @returns {Promise<{ passed: boolean, violations: unknown[], steps: unknown[], meta: Record<string, unknown> }>}
 */
export async function run(inputConfig = {}) {
  const cwd = /** @type {string} */ (inputConfig.cwd ?? process.cwd());
  let fileConfig = {};

  if (inputConfig.configPath) {
    fileConfig = await loadConfig(/** @type {string} */ (inputConfig.configPath), cwd);
  } else if (inputConfig.loadFileConfig !== false) {
    try {
      fileConfig = await loadConfig(undefined, cwd);
    } catch {
      fileConfig = {};
    }
  }

  const { configPath, loadFileConfig, ...cliPatch } = inputConfig;
  const globalConfig = resolveConfig(fileConfig, cliPatch, { cwd });
  const logger = inputConfig.logger ?? defaultLogger;
  globalConfig.logger = logger;

  const checksDir = /** @type {string} */ (globalConfig.checksDir) ?? "./.chekr/checks";
  const checks = await loadChecks(checksDir, cwd, logger);
  const ordered = resolveStepOrder(checks, globalConfig);

  // Resolve CLI `--<selector>.<KEY>` overrides to canonical check ids so the
  // per-step merge can look them up by id, isolated from same-named keys
  // declared in other steps.
  globalConfig.stepConfigsById = resolveStepConfigsById(globalConfig.stepConfigs, checks);

  const stepResults = await runSteps({
    checks: ordered,
    globalConfig,
  });

  const passed = stepResults.every((s) => s.status === "pass");
  const violations = stepResults.flatMap((s) => s.violations || []);
  const suppressedFindings = stepResults.flatMap((s) => s.suppressedFindings || []);
  const diagnostics = deduplicateDiagnostics(stepResults.flatMap((s) => s.diagnostics || []));

  const result = {
    passed,
    violations,
    suppressedFindings,
    ignoredFiles: [],
    diagnostics,
    steps: stepResults,
    meta: {
      timestamp: new Date().toISOString(),
      cwd,
      checkCount: ordered.length,
      scanMode: globalConfig.scanMode ?? "full",
      bail: globalConfig.bail !== false,
      mode: globalConfig.bail === false ? "audit" : "normal",
    },
  };

  if (globalConfig.reporter !== false) {
    report(result, globalConfig);
  }

  return result;
}

/**
 * Resolve selector-keyed CLI step overrides to a map keyed by canonical id.
 * When two selectors resolve to the same id, later ones win (shallow-merged).
 * Throws when a selector matches no step, so a typo can never be swallowed.
 * @throws {ConfigError}
 * @param {unknown} stepConfigs
 * @param {import('./loader.js').LoadedCheck[]} checks
 * @returns {Record<string, Record<string, unknown>>}
 */
function resolveStepConfigsById(stepConfigs, checks) {
  /** @type {Record<string, Record<string, unknown>>} */
  const byId = {};
  if (!stepConfigs || typeof stepConfigs !== "object") return byId;

  for (const [selector, values] of Object.entries(
    /** @type {Record<string, Record<string, unknown>>} */ (stepConfigs),
  )) {
    const id = resolveStepSelector(selector, checks);
    if (!id) {
      // Hard failure, not a warning: a silently dropped `--a.b=c` override once
      // invalidated an entire benchmark run (--experimental.codeGraph.enabled=false
      // was accepted, mapped to an unknown step, and discarded).
      throw new ConfigError(
        `--${selector}.* override targets unknown step "${selector}". ` +
          "Use a step id, number, or name from `chekr list`.",
      );
    }
    byId[id] = { ...(byId[id] ?? {}), ...values };
  }

  return byId;
}

function deduplicateDiagnostics(diagnostics) {
  const seen = new Set();
  return diagnostics.filter((diagnostic) => {
    const key = [
      diagnostic.code,
      diagnostic.file,
      diagnostic.line,
      diagnostic.column,
      diagnostic.message,
    ].join("\u0000");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export { ENGINE_DEFAULTS } from "./config/defaults.js";
export { loadConfig } from "./config/load-config.js";
export { resolveConfig } from "./config/resolve-config.js";
export { ConfigError, validateConfig } from "./config/validate-config.js";
