import { cliToConfigPatch } from "../argv/cli-to-config-patch.js";
import { AnalysisRecorder } from "../lib/core/analysis/recorder.js";
import { loadConfig, resolveConfig } from "../lib/core/engine.js";
import { loadChecks, resolveStepOrder } from "../lib/core/loader.js";
import { resolveStepSelector } from "../lib/helpers/index.js";
import { bold, dim, fail, fail as failColor, info, pass as passColor } from "../lib/utils/index.js";

/**
 * Normalize a rule config entry into its default value and optional description.
 * @param {unknown} entry
 * @returns {{ value: unknown, description?: string }}
 */
function describeEntry(entry) {
  if (entry && typeof entry === "object" && !Array.isArray(entry) && "default" in entry) {
    const record = /** @type {{ default: unknown, description?: string }} */ (entry);
    return { value: record.default, description: record.description };
  }
  return { value: entry };
}

/**
 * Render a config value for display / override examples.
 * @param {unknown} value
 * @returns {string}
 */
function formatValue(value) {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return String(value);
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * Keep the step list readable when a rule has a long description or config.
 * @param {string} value
 * @param {number} limit
 * @returns {string}
 */
function truncate(value, limit) {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > limit ? `${compact.slice(0, limit - 1)}…` : compact;
}

/**
 * `chekr step list` — print all discovered steps in execution order.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {{ logger?: import("../cli/logger.js").Logger }} [context]
 */
export async function listStepCommand(flags, positionals, cwd, context = {}) {
  const { patch } = cliToConfigPatch(flags, positionals);
  let fileConfig = {};
  try {
    fileConfig = patch.configPath
      ? await loadConfig(/** @type {string} */ (patch.configPath), cwd)
      : await loadConfig(undefined, cwd);
  } catch {
    fileConfig = {};
  }

  const config = resolveConfig(fileConfig, patch, { cwd });
  const checksDir = /** @type {string} */ (config.checksDir ?? "./.chekr/checks");
  const checks = await loadChecks(checksDir, cwd);
  const ordered = resolveStepOrder(checks, config);

  if (ordered.length === 0) {
    context.logger?.info("No checks discovered.");
    return { passed: true };
  }

  context.logger?.info(`Steps (${ordered.length})\n`);
  context.logger?.info(
    "  #   Name                      Description                                      Config",
  );
  context.logger?.info(
    "  --  ------------------------  ----------------------------------------------  --------------------",
  );

  for (const [index, check] of ordered.entries()) {
    const stepNumber = check.step ?? index + 1;
    const name = check.name ?? check.id.replace(/^check_/, "");
    const description = truncate(check.description ?? "—", 46);
    const ruleConfig = /** @type {Record<string, unknown>} */ (check.ruleConfig ?? {});
    const configKeys = Object.keys(ruleConfig);
    const override =
      check.config && typeof check.config === "object"
        ? /** @type {{ config?: Record<string, unknown> }} */ (check.config.config ?? {})
        : {};
    const configSummary = configKeys.length
      ? truncate(
          configKeys
            .map(
              (key) =>
                `${key}=${formatValue(Object.hasOwn(override, key) ? override[key] : describeEntry(ruleConfig[key]).value)}`,
            )
            .join(", "),
          20,
        )
      : "—";

    context.logger?.info(
      `  ${String(stepNumber).padStart(2)}  ${truncate(name, 24).padEnd(24)}  ${description.padEnd(46)}  ${configSummary}`,
    );
  }
  context.logger?.info("");
  return { passed: true };
}

/**
 * `chekr --details <selector>` — print a single step's details and configurable
 * constants. Accepts a selector of id, name, or step number.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {{ logger?: import("../cli/logger.js").Logger }} [context]
 */
export async function detailsCommand(flags, positionals, cwd, context = {}) {
  const selector = typeof flags.details === "string" ? flags.details : positionals[0];
  if (!selector) {
    context.logger?.error(fail("Error: Missing step selector."));
    context.logger?.error("Usage: chekr --details <step-id | step-name | step-number>");
    return { passed: false };
  }

  const { patch } = cliToConfigPatch(flags, positionals);

  let fileConfig = {};
  try {
    fileConfig = patch.configPath
      ? await loadConfig(/** @type {string} */ (patch.configPath), cwd)
      : await loadConfig(undefined, cwd);
  } catch {
    fileConfig = {};
  }

  const config = resolveConfig(fileConfig, patch, { cwd });
  const checksDir = /** @type {string} */ (config.checksDir ?? "./.chekr/checks");

  const checks = await loadChecks(checksDir, cwd, context.logger);
  const ordered = resolveStepOrder(checks, config);

  if (checks.length === 0) {
    context.logger?.error("No checks discovered.");
    return { passed: false };
  }

  const id = resolveStepSelector(selector, checks);
  const check = id ? checks.find((c) => c.id === id) : undefined;

  if (!check) {
    context.logger?.error(fail(`Error: No step matches selector "${selector}".`));
    context.logger?.error(dim("Run `chekr list` to see available steps."));
    return { passed: false };
  }

  const orderIndex = ordered.findIndex((c) => c.id === check.id);
  const stepNumber = check.step ?? (orderIndex >= 0 ? orderIndex + 1 : checks.indexOf(check) + 1);

  context.logger?.info(bold(`\nStep ${stepNumber}: ${check.name ?? check.id}`));
  context.logger?.info(`  ${dim("id")}      ${check.id}`);
  if (check.name) context.logger?.info(`  ${dim("name")}    ${check.name}`);
  context.logger?.info(`  ${dim("step")}    ${stepNumber}`);
  context.logger?.info(`  ${dim("file")}    ${check.filename}`);

  if (check.description) {
    context.logger?.info(`\n${bold("Description")}`);
    for (const line of check.description.split("\n")) {
      context.logger?.info(`  ${line}`);
    }
  }

  const ruleConfig = /** @type {Record<string, unknown>} */ (check.ruleConfig ?? {});
  const configOverrides =
    check.config && typeof check.config === "object"
      ? /** @type {Record<string, unknown>} */ (
          /** @type {{ config?: Record<string, unknown> }} */ (check.config).config ?? {}
        )
      : {};
  const keys = Object.keys(ruleConfig);

  if (keys.length === 0) {
    context.logger?.info(`\n${dim("This step declares no configurable constants.")}`);
  } else {
    context.logger?.info(`\n${bold("Configurable constants")}`);
    for (const key of keys) {
      const { value: ruleDefault, description } = describeEntry(ruleConfig[key]);
      const hasOverride = Object.hasOwn(configOverrides, key);
      const effective = hasOverride ? configOverrides[key] : ruleDefault;

      context.logger?.info(`\n  ${bold(key)} = ${formatValue(effective)}`);
      context.logger?.info(`    ${dim("default")}  ${formatValue(ruleDefault)}`);
      if (hasOverride) {
        context.logger?.info(
          `    ${dim("config")}   ${formatValue(configOverrides[key])} ${dim("(chekr.config.js)")}`,
        );
      }
      if (description) {
        context.logger?.info(`    ${dim("about")}    ${description}`);
      }
    }

    const exampleKey = keys[0];
    const { value: exampleValue } = describeEntry(ruleConfig[exampleKey]);
    context.logger?.info(`\n${bold("Override for a single run")}`);
    context.logger?.info(
      info(`  chekr run --${check.id}.${exampleKey}=${formatValue(exampleValue)}`),
    );
    context.logger?.info(
      dim(`  # selector may also be a name or number, e.g. --${stepNumber}.${exampleKey}=...`),
    );

    context.logger?.info(`\n${bold("Override in chekr.config.js")}`);
    context.logger?.info(
      dim(
        `  steps: [{ id: "${check.id}", config: { ${exampleKey}: ${formatValue(exampleValue)} } }]`,
      ),
    );
  }
  context.logger?.info("");

  // Analysis History for this step
  const analysisFile = /** @type {string | undefined} */ (config.analysisFile);
  const recorder = new AnalysisRecorder(cwd, analysisFile);
  const history = await recorder.getHistory();
  const stepHistory = history.filter((r) => r.stepId === check.id);

  if (stepHistory.length > 0) {
    context.logger?.info(`\n${bold("Analysis History")}`);
    context.logger?.info(
      "  Timestamp                 Status  Files  Pass   Fail   Ignored  Violations  Duration",
    );
    context.logger?.info(
      "  ------------------------  ------  -----  -----  -----  -------  ----------  --------",
    );

    const lastRecords = stepHistory.slice(-5);
    for (const record of lastRecords) {
      const timestamp = new Date(record.timestamp).toLocaleString();
      const status = record.status === "pass" ? passColor("PASS") : failColor("FAIL");
      const duration = `${record.duration}ms`.padStart(8);
      const total = String(record.filesChecked).padStart(5);
      const passCount = String(record.passCount).padStart(5);
      const failCount = String(record.failCount).padStart(5);
      const ignored = String(record.ignoreCount || 0).padStart(7);
      const violations = String(record.totalViolations).padStart(10);

      context.logger?.info(
        `  ${timestamp.padEnd(24)}  ${status}  ${total}  ${passCount}  ${failCount}  ${ignored}  ${violations}  ${duration}`,
      );
    }

    if (stepHistory.length > 5) {
      context.logger?.info(dim(`  ... and ${stepHistory.length - 5} more records.`));
    }

    const avgDuration = stepHistory.reduce((sum, r) => sum + r.duration, 0) / stepHistory.length;
    const totalPass = stepHistory.filter((r) => r.status === "pass").length;

    context.logger?.info(`\n  ${bold("Step Stats")}`);
    context.logger?.info(`  Total runs:   ${stepHistory.length}`);
    context.logger?.info(
      `  Success rate: ${((totalPass / stepHistory.length) * 100).toFixed(1)}% (${totalPass} pass, ${stepHistory.length - totalPass} fail)`,
    );
    context.logger?.info(`  Avg duration: ${avgDuration.toFixed(1)}ms`);
    context.logger?.info("");
  }
  return { passed: true };
}
