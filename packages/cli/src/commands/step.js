import { cliToConfigPatch } from "../argv/cli-to-config-patch.js";
import { loadConfig, resolveConfig } from "../lib/core/engine.js";
import { loadChecks, resolveStepOrder } from "../lib/core/loader.js";
import { resolveStepSelector } from "../lib/helpers/index.js";
import { bold, dim, fail, info } from "../lib/utils/index.js";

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
 */
export async function listStepCommand(flags, positionals, cwd) {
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
    console.log("No checks discovered.");
    return;
  }

  console.log(`Steps (${ordered.length})\n`);
  console.log(
    "  #   Name                      Description                                      Config",
  );
  console.log(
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

    console.log(
      `  ${String(stepNumber).padStart(2)}  ${truncate(name, 24).padEnd(24)}  ${description.padEnd(46)}  ${configSummary}`,
    );
  }
  console.log("");
}

/**
 * `chekr --details <selector>` — print a single step's details and configurable
 * constants. Accepts a selector of id, name, or step number.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 */
export async function detailsCommand(flags, positionals, cwd) {
  const selector = typeof flags.details === "string" ? flags.details : positionals[0];
  if (!selector) {
    console.log(fail("Error: Missing step selector."));
    console.log("Usage: chekr --details <step-id | step-name | step-number>");
    process.exitCode = 1;
    return;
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

  const checks = await loadChecks(checksDir, cwd);
  const ordered = resolveStepOrder(checks, config);

  if (checks.length === 0) {
    console.log("No checks discovered.");
    process.exitCode = 1;
    return;
  }

  const id = resolveStepSelector(selector, checks);
  const check = id ? checks.find((c) => c.id === id) : undefined;

  if (!check) {
    console.log(fail(`Error: No step matches selector "${selector}".`));
    console.log(dim("Run `chekr list` to see available steps."));
    process.exitCode = 1;
    return;
  }

  const orderIndex = ordered.findIndex((c) => c.id === check.id);
  const stepNumber = check.step ?? (orderIndex >= 0 ? orderIndex + 1 : checks.indexOf(check) + 1);

  console.log(bold(`\nStep ${stepNumber}: ${check.name ?? check.id}`));
  console.log(`  ${dim("id")}      ${check.id}`);
  if (check.name) console.log(`  ${dim("name")}    ${check.name}`);
  console.log(`  ${dim("step")}    ${stepNumber}`);
  console.log(`  ${dim("file")}    ${check.filename}`);

  if (check.description) {
    console.log(`\n${bold("Description")}`);
    for (const line of check.description.split("\n")) {
      console.log(`  ${line}`);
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
    console.log(`\n${dim("This step declares no configurable constants.")}\n`);
    return;
  }

  console.log(`\n${bold("Configurable constants")}`);
  for (const key of keys) {
    const { value: ruleDefault, description } = describeEntry(ruleConfig[key]);
    const hasOverride = Object.hasOwn(configOverrides, key);
    const effective = hasOverride ? configOverrides[key] : ruleDefault;

    console.log(`\n  ${bold(key)} = ${formatValue(effective)}`);
    console.log(`    ${dim("default")}  ${formatValue(ruleDefault)}`);
    if (hasOverride) {
      console.log(
        `    ${dim("config")}   ${formatValue(configOverrides[key])} ${dim("(chekr.config.js)")}`,
      );
    }
    if (description) {
      console.log(`    ${dim("about")}    ${description}`);
    }
  }

  const exampleKey = keys[0];
  const { value: exampleValue } = describeEntry(ruleConfig[exampleKey]);
  console.log(`\n${bold("Override for a single run")}`);
  console.log(info(`  chekr run --${check.id}.${exampleKey}=${formatValue(exampleValue)}`));
  console.log(
    dim(`  # selector may also be a name or number, e.g. --${stepNumber}.${exampleKey}=...`),
  );

  console.log(`\n${bold("Override in chekr.config.js")}`);
  console.log(
    dim(
      `  steps: [{ id: "${check.id}", config: { ${exampleKey}: ${formatValue(exampleValue)} } }]`,
    ),
  );
  console.log("");
}
