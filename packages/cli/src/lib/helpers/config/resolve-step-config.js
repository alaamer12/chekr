import { mergeConfig } from "./merge-config.js";
import { pickDefined } from "./pick-defined.js";

/** Fields intentionally inherited by nested checkers. */
export const SUB_CHECKER_INHERITABLE_FIELDS = [
  "include",
  "exclude",
  "gitignore",
  "extensions",
  "scope",
  "ignoreMarker",
  "bail",
  "concurrency",
];

/**
 * Normalize a rule's declared config defaults to plain runtime values.
 * Descriptor entries (`{ default, description }`) collapse to their `default`.
 * @param {Record<string, unknown> | undefined} ruleConfig
 * @returns {Record<string, unknown>}
 */
function normalizeRuleDefaults(ruleConfig) {
  /** @type {Record<string, unknown>} */
  const out = {};
  if (!ruleConfig || typeof ruleConfig !== "object") return out;
  for (const [key, value] of Object.entries(ruleConfig)) {
    out[key] =
      value && typeof value === "object" && !Array.isArray(value) && "default" in value
        ? /** @type {{ default: unknown }} */ (value).default
        : value;
  }
  return out;
}

/**
 * Coerce a value to a plain constants object, or `{}` otherwise.
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function asConstants(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : {};
}

/**
 * Resolve per-step config from global defaults, step overrides, and CLI patch.
 * @param {Record<string, unknown>} global
 * @param {Record<string, unknown>} step
 * @param {Record<string, unknown>} [cliStepPatch]
 * @param {Record<string, unknown>} [ruleConfig] Rule-declared config defaults.
 * @returns {Record<string, unknown>}
 */
export function resolveStepConfig(global, step, cliStepPatch = {}, ruleConfig = {}) {
  const stepPart = step ?? {};

  const globalInclude = global.include;
  const globalExclude = Array.isArray(global.exclude) ? global.exclude : [];
  const stepExclude = Array.isArray(stepPart.exclude) ? stepPart.exclude : [];

  const resolved = pickDefined({
    id: stepPart.id,
    step: stepPart.step,
    description: stepPart.description,
    enabled: stepPart.enabled !== undefined ? stepPart.enabled : true,
    include: stepPart.include !== undefined ? stepPart.include : globalInclude,
    exclude:
      globalExclude.length > 0 || stepExclude.length > 0
        ? [...globalExclude, ...stepExclude]
        : undefined,
    gitignore: stepPart.gitignore !== undefined ? stepPart.gitignore : global.gitignore,
    extensions: stepPart.extensions,
    scope: stepPart.scope,
    ignoreMarker: stepPart.ignoreMarker !== undefined ? stepPart.ignoreMarker : global.ignoreMarker,
    bail: stepPart.bail !== undefined ? stepPart.bail : global.bail,
    concurrency: stepPart.concurrency !== undefined ? stepPart.concurrency : global.concurrency,
    options: stepPart.options,
    optimize: stepPart.optimize,
    parallel_family: stepPart.parallel_family,
    subCheckers: stepPart.subCheckers,
  });

  const merged = mergeConfig(resolved, pickDefined(cliStepPatch));

  // Per-step configurable constants, isolated by step id.
  // Precedence: rule defaults < chekr.config.js step.config < CLI overrides.
  const id = /** @type {string | undefined} */ (stepPart.id);
  const cliOverrides = id && global.stepConfigsById ? asConstants(global.stepConfigsById[id]) : {};
  merged.config = {
    ...normalizeRuleDefaults(ruleConfig),
    ...asConstants(stepPart.config),
    ...asConstants(cliStepPatch.config),
    ...cliOverrides,
  };

  return merged;
}

/** Resolve a child from parent values using an explicit inheritance allowlist. */
export function resolveSubCheckerConfig(parent, child) {
  const inherited = {};
  for (const field of SUB_CHECKER_INHERITABLE_FIELDS) {
    if (parent[field] !== undefined) inherited[field] = parent[field];
  }
  return resolveStepConfig(inherited, { ...inherited, ...child });
}
