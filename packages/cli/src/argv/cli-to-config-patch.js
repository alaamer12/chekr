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

  const descriptors = [
    { flag: "config", destination: "configPath" },
    { flag: "reporter", destination: "reporter" },
    { flag: "report", destination: "reportFile" },
    { flag: "ignore-marker", destination: "ignoreMarker" },
    { flag: "gitignore", destination: "gitignore" },
    { flag: "checks-dir", destination: "checksDir" },
    { flag: "fixes-dir", destination: "fixesDir" },
    { flag: "keep-on", destination: "keepOn" },
    { flag: "verbose", destination: "verbose" },
  ];
  for (const descriptor of descriptors) {
    if (flags[descriptor.flag] !== undefined)
      patch[descriptor.destination] = flags[descriptor.flag];
  }

  if (flags["no-bail"] === true || flags.pass === true) patch.bail = false;
  if (flags["no-cache"] === true) patch.cache = false;
  if (flags["clear-cache"] === true) actions.clearCache = true;
  if (flags["no-parallel"] === true) patch.parallel = false;
  if (flags["no-gitignore"] === true) patch.gitignore = null;
  // Code Graph Context. `no-cgc` is applied last so it wins when both are passed.
  for (const [flag, enabled] of /** @type {[string, boolean][]} */ ([
    ["cgc", true],
    ["no-cgc", false],
  ])) {
    if (flags[flag] !== true) continue;
    const experimental = /** @type {Record<string, unknown>} */ (patch.experimental ?? {});
    const codeGraph = /** @type {Record<string, unknown>} */ (experimental.codeGraph ?? {});
    patch.experimental = { ...experimental, codeGraph: { ...codeGraph, enabled } };
  }

  if (flags.changed === true) patch.scanMode = "changed";
  if (flags.staged === true) patch.scanMode = "staged";
  if (typeof flags.concurrency === "string")
    patch.concurrency = parsePositiveInt(flags.concurrency, ENGINE_DEFAULTS.concurrency);
  if (typeof flags["large-diff-threshold"] === "string")
    patch.largeDiffThreshold = parsePositiveInt(flags["large-diff-threshold"], 20);

  for (const flag of ["skip", "only", "steps", "disable", "enable", "include", "exclude"]) {
    if (typeof flags[flag] === "string") {
      const destination = flag === "steps" ? "stepOrder" : flag;
      patch[destination] = parseArgsString(flags[flag]);
    }
  }
  if (typeof flags["ignore-path"] === "string") {
    patch.exclude = [
      .../** @type {string[]} */ (patch.exclude ?? []),
      ...parseArgsString(flags["ignore-path"]),
    ];
  }
  if (positionals[0]) patch.scanPath = positionals[0];

  const stepConfigs = collectStepConfigs(flags);
  if (stepConfigs) {
    patch.stepConfigs = stepConfigs;
  }

  return { patch, actions };
}
