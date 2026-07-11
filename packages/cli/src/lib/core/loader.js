import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { logger as defaultLogger } from "../../cli/logger.js";
import { deriveCheckExport, resolveStepSelectors, toAbsolute } from "../helpers/index.js";

/**
 * A single configurable constant declared by a rule. May be a bare default
 * value or a descriptor object carrying a default plus documentation.
 * @typedef {unknown | { default: unknown, description?: string }} RuleConfigEntry
 */

/**
 * @typedef {object} LoadedCheck
 * @property {string} id
 * @property {string} filename
 * @property {Function} fn
 * @property {Function} [repoFn]
 * @property {Function} [checkProject]
 * @property {number} [step]
 * @property {string} [name]
 * @property {string} [description]
 * @property {Record<string, RuleConfigEntry>} [ruleConfig]
 * @property {Record<string, unknown>} [config]
 */

/**
 * Parse the leading `/** ... *\/` block of a check module into a plain
 * description string. Strips leading `*` gutters and drops `@tag` lines.
 * @param {string} source
 * @returns {string | undefined}
 */
function parseModuleDoc(source) {
  const match = source.match(/^\uFEFF?\s*\/\*\*([\s\S]*?)\*\//);
  if (!match) return undefined;

  const text = match[1]
    .split("\n")
    .map((line) => line.replace(/^\s*\*?\s?/, "").replace(/\s+$/, ""))
    .filter((line) => !line.trim().startsWith("@"))
    .join("\n")
    .trim();

  return text.length > 0 ? text : undefined;
}

/**
 * Extract rule-declared config defaults from a module export.
 * Accepts a plain object or a 0-arg function returning one; descriptor
 * entries (`{ default, description }`) are preserved verbatim.
 * @param {unknown} configExport
 * @returns {Record<string, RuleConfigEntry>}
 */
function extractRuleConfig(configExport) {
  let value = configExport;
  if (typeof value === "function") {
    value = value.length === 0 ? value() : undefined;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return /** @type {Record<string, RuleConfigEntry>} */ (value);
  }
  return {};
}

/**
 * Discover and load check_*.js modules from checksDir.
 * @param {string} checksDir
 * @param {string} cwd
 * @param {{ warn?: (...values: unknown[]) => void }} [logger]
 * @returns {Promise<LoadedCheck[]>}
 */
export async function loadChecks(checksDir, cwd, logger = defaultLogger) {
  const absoluteDir = toAbsolute(checksDir, cwd);
  let entries;

  try {
    entries = await readdir(absoluteDir);
  } catch {
    return [];
  }

  const checkFiles = entries
    .filter((name) => name.startsWith("check_") && name.endsWith(".js"))
    .sort();

  const loaded = [];

  for (const filename of checkFiles) {
    const id = filename.replace(/\.js$/, "");
    const filePath = path.join(absoluteDir, filename);

    const sourceCode = await readFile(filePath, "utf8");
    if (!sourceCode.includes("buildIgnoredLines(")) {
      logger.warn?.(
        `\x1b[33m⚠️  Warning: ${filename} does not call buildIgnoredLines(). This script will ignore @chekr-ignore comments and may produce incorrect analysis.\x1b[0m`,
      );
    }
    const mod = await import(pathToFileURL(filePath).href);
    const exportName = deriveCheckExport(filename);
    const fn = mod[exportName];
    const repoFn = mod[`${exportName}Repo`];
    const checkProject = mod.checkProject;

    if (typeof fn !== "function") {
      throw new Error(`Check ${filename} must export function ${exportName}`);
    }

    const ruleConfig = extractRuleConfig(mod.config);
    const description = parseModuleDoc(sourceCode);

    loaded.push({
      id,
      filename,
      fn,
      ...(typeof repoFn === "function" ? { repoFn } : {}),
      ...(typeof checkProject === "function" ? { checkProject } : {}),
      ...(typeof mod.name === "string" && mod.name.length > 0 ? { name: mod.name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(Object.keys(ruleConfig).length > 0 ? { ruleConfig } : {}),
    });
  }

  return loaded;
}

/**
 * Resolve step order from config and discovered checks.
 * Precedence: only > stepOrder > config.steps > alphabetical.
 * @param {LoadedCheck[]} checks
 * @param {Record<string, unknown>} config
 * @returns {LoadedCheck[]}
 */
export function resolveStepOrder(checks, config) {
  const byId = new Map(checks.map((c) => [c.id, c]));
  const configSteps = Array.isArray(config.steps) ? config.steps : [];

  for (const step of configSteps) {
    const check = byId.get(/** @type {{ id: string }} */ (step).id);
    if (check) {
      // Only override docstring/discovery-derived fields when the config
      // actually provides a value, so an omitted key keeps the rule's default.
      if (step.step !== undefined) check.step = step.step;
      if (step.description !== undefined) check.description = step.description;
      if (step.name !== undefined) check.name = step.name;
      check.config = step;
    }
  }

  let ordered = [...checks];

  // Every step-targeting list accepts selectors (id | name | number); normalize
  // them to canonical ids up front so the rest of the logic matches by id.
  const only = resolveStepSelectors(/** @type {string[]} */ (config.only ?? []), checks);
  if (only.length > 0) {
    ordered = only.map((id) => byId.get(id)).filter(Boolean);
  } else {
    const stepOrder = resolveStepSelectors(
      /** @type {string[] | undefined} */ (config.stepOrder) ?? [],
      checks,
    );
    if (stepOrder.length) {
      ordered = stepOrder.map((id) => byId.get(id)).filter(Boolean);
    } else if (configSteps.length > 0) {
      const stepIds = configSteps.map((s) => /** @type {{ id: string }} */ (s).id);
      const fromConfig = stepIds.map((id) => byId.get(id)).filter(Boolean);
      // When a `steps` array is present, it is an explicit allowlist.
      // Checks discovered on disk but NOT listed in `steps` are skipped.
      // To re-enable an omitted check, add it back to `steps` or use `config.enable`.
      ordered = [...fromConfig];
    }
  }

  const disable = new Set(
    resolveStepSelectors(/** @type {string[]} */ (config.disable ?? []), checks),
  );
  const enable = new Set(
    resolveStepSelectors(/** @type {string[]} */ (config.enable ?? []), checks),
  );
  const skip = new Set(resolveStepSelectors(/** @type {string[]} */ (config.skip ?? []), checks));

  return ordered.filter((check) => {
    if (enable.has(check.id)) return true;
    if (disable.has(check.id)) return false;

    const stepConfig = check.config ?? configSteps.find((s) => s.id === check.id);
    if (stepConfig && stepConfig.enabled === false) return false;

    if (skip.has(check.id)) return false;

    return true;
  });
}
