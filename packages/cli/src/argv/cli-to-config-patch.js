import { ENGINE_DEFAULTS } from "../lib/core/config/defaults.js";
import { parseArgsString, parsePositiveInt } from "../lib/helpers/index.js";

/** @typedef {{ patch: Record<string, unknown>, actions: Record<string, boolean> }} CliParseResult */

/**
 * Coerce a raw CLI value into a typed config value.
 * Order: boolean → number → JSON (array/object) → string.
 * @param {string | boolean} raw
 * @returns {unknown}
 */
export function coerceConfigValue(raw) {
  if (typeof raw === "boolean") return raw;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw !== "" && !Number.isNaN(Number(raw))) return Number(raw);

  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // Not valid JSON — fall back to the raw string.
    }
  }

  return raw;
}

/**
 * Extract selector-scoped per-step overrides from dotted flags
 * (`--<selector>.<KEY>=<value>`) into a `{ [selector]: { [KEY]: value } }` map.
 * The selector is split on the first dot so keys may themselves contain dots.
 * @param {Record<string, string | boolean>} flags
 * @returns {Record<string, Record<string, unknown>> | undefined}
 */
function collectStepConfigs(flags) {
  /** @type {Record<string, Record<string, unknown>>} */
  const stepConfigs = {};
  let found = false;

  for (const [name, value] of Object.entries(flags)) {
    const dot = name.indexOf(".");
    if (dot <= 0) continue;

    const selector = name.slice(0, dot);
    const key = name.slice(dot + 1);
    if (key === "") continue; // malformed `--selector.=`

    if (!stepConfigs[selector]) stepConfigs[selector] = {};
    stepConfigs[selector][key] = coerceConfigValue(value);
    found = true;
  }

  return found ? stepConfigs : undefined;
}

/**
 * Map parsed CLI flags to engine config patch and side-effect actions.
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @returns {CliParseResult}
 */
export function cliToConfigPatch(flags, positionals) {
  /** @type {Record<string, unknown>} */
  const patch = {};
  /** @type {Record<string, boolean>} */
  const actions = {};

  if (typeof flags.config === "string") {
    patch.configPath = flags.config;
  }

  if (flags["no-bail"] === true || flags.pass === true) {
    patch.bail = false;
  }

  if (flags["no-cache"] === true) {
    patch.cache = false;
  }

  if (flags["clear-cache"] === true) {
    actions.clearCache = true;
  }

  if (typeof flags.concurrency === "string") {
    patch.concurrency = parsePositiveInt(flags.concurrency, ENGINE_DEFAULTS.concurrency);
  }

  if (flags["no-parallel"] === true) {
    patch.parallel = false;
  }

  if (typeof flags.reporter === "string") {
    patch.reporter = flags.reporter;
  }

  if (typeof flags.report === "string") {
    patch.reportFile = flags.report;
  }

  if (flags.verbose === true) {
    patch.verbose = true;
  }

  if (typeof flags["ignore-marker"] === "string") {
    patch.ignoreMarker = flags["ignore-marker"];
  }

  if (flags["no-gitignore"] === true) {
    patch.gitignore = null;
  } else if (typeof flags.gitignore === "string") {
    patch.gitignore = flags.gitignore;
  }

  if (typeof flags["checks-dir"] === "string") {
    patch.checksDir = flags["checks-dir"];
  }

  if (typeof flags["fixes-dir"] === "string") {
    patch.fixesDir = flags["fixes-dir"];
  }

  if (flags.changed === true) {
    patch.scanMode = "changed";
  }

  if (flags.staged === true) {
    patch.scanMode = "staged";
  }

  if (typeof flags.skip === "string") {
    patch.skip = parseArgsString(flags.skip);
  }

  if (typeof flags.only === "string") {
    patch.only = parseArgsString(flags.only);
  }

  if (typeof flags.exclude === "string") {
    patch.exclude = parseArgsString(flags.exclude);
  }

  if (typeof flags.include === "string") {
    patch.include = parseArgsString(flags.include);
  }

  if (typeof flags["ignore-path"] === "string") {
    patch.exclude = [
      .../** @type {string[]} */ (patch.exclude ?? []),
      ...parseArgsString(flags["ignore-path"]),
    ];
  }

  if (typeof flags.steps === "string") {
    patch.stepOrder = parseArgsString(flags.steps);
  }

  if (typeof flags.disable === "string") {
    patch.disable = parseArgsString(flags.disable);
  }

  if (typeof flags.enable === "string") {
    patch.enable = parseArgsString(flags.enable);
  }

  if (positionals[0]) {
    patch.scanPath = positionals[0];
  }

  if (flags["keep-on"] === true) {
    patch.keepOn = true;
  }

  if (typeof flags["large-diff-threshold"] === "string") {
    const n = parseInt(flags["large-diff-threshold"], 10);
    if (!Number.isNaN(n) && n > 0) patch.largeDiffThreshold = n;
  }

  const stepConfigs = collectStepConfigs(flags);
  if (stepConfigs) {
    patch.stepConfigs = stepConfigs;
  }

  return { patch, actions };
}
