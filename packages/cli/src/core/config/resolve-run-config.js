import { resolve } from "node:path";
import { defineConfig } from "../../contracts/define-config.js";
import { isPlainObject, resolveCheckerParams } from "../../contracts/parameters.js";
import { loadChecker } from "../checkers/load-checker.js";

const TARGET_MODES = new Set(["full", "changed", "staged"]);
const GROUPING_MODES = new Set(["rule", "fixStrategy", "checker", "severity"]);
const OUTPUT_FORMATS = new Set(["agent", "terminal"]);

function hasOwn(value, key) {
  return Object.hasOwn(value, key);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function assertNonEmptyString(value, path) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

function assertRecord(value, path) {
  if (!isPlainObject(value)) throw new TypeError(`${path} must be a plain object`);
}

function validateCheckerSelection(checkers, path, knownCheckers) {
  if (!Array.isArray(checkers)) throw new TypeError(`${path} must be an array of checker names`);

  const selected = new Set();
  for (const name of checkers) {
    assertNonEmptyString(name, `${path} entry`);
    if (!knownCheckers.has(name)) {
      throw new Error(`Unknown checker "${name}" referenced by ${path}`);
    }
    if (selected.has(name)) throw new Error(`Duplicate checker "${name}" at ${path}`);
    selected.add(name);
  }
}

function validateTargetSelections(targets, path, knownTargets) {
  assertRecord(targets, path);
  for (const [name, mode] of Object.entries(targets)) {
    assertNonEmptyString(name, `${path} entry`);
    if (!knownTargets.has(name)) throw new Error(`Unknown target "${name}" referenced by ${path}`);
    if (!TARGET_MODES.has(mode)) {
      throw new Error(`${path}.${name} must be one of: ${[...TARGET_MODES].join(", ")}`);
    }
  }
}

function validateParamSelections(params, path, knownCheckers) {
  assertRecord(params, path);
  for (const [checkerName, checkerParams] of Object.entries(params)) {
    assertNonEmptyString(checkerName, `${path} checker name`);
    if (!knownCheckers.has(checkerName)) {
      throw new Error(`Unknown checker "${checkerName}" referenced by ${path}`);
    }
    assertRecord(checkerParams, `${path}.${checkerName}`);
  }
}

function validateGrouping(grouping, path) {
  if (grouping === "auto" || grouping === "none") return;
  assertRecord(grouping, path);
  for (const key of Object.keys(grouping)) {
    if (key !== "by") throw new TypeError(`Unknown field "${key}" at ${path}`);
  }
  if (!GROUPING_MODES.has(grouping.by)) {
    throw new TypeError(`${path}.by must be one of: ${[...GROUPING_MODES].join(", ")}`);
  }
}

function applyTargetSelections(targets, selections) {
  if (!selections) return;
  for (const [name, mode] of Object.entries(selections)) targets.set(name, mode);
}

function paramsForChecker(params, checkerName) {
  return params && hasOwn(params, checkerName) ? params[checkerName] : undefined;
}

export async function resolveRunConfig(config, options = {}) {
  defineConfig(config);
  assertRecord(options, "Run options");

  const cwd = resolve(options.cwd ?? process.cwd());
  const knownCheckers = new Set(Object.keys(config.checkers));
  const knownTargets = new Set(Object.keys(config.targets));
  const invocationName = options.invocation;

  if (invocationName !== undefined) {
    assertNonEmptyString(invocationName, "options.invocation");
    if (!config.invocations || !hasOwn(config.invocations, invocationName)) {
      throw new Error(`Unknown invocation "${invocationName}"`);
    }
  }

  const invocation = invocationName === undefined ? undefined : config.invocations[invocationName];
  const profile =
    invocation?.profile === undefined ? undefined : config.profiles[invocation.profile];

  if (options.checkers !== undefined) {
    validateCheckerSelection(options.checkers, "options.checkers", knownCheckers);
  }
  if (options.targets !== undefined) {
    validateTargetSelections(options.targets, "options.targets", knownTargets);
  }
  if (options.params !== undefined) {
    validateParamSelections(options.params, "options.params", knownCheckers);
  }
  if (options.failFast !== undefined && typeof options.failFast !== "boolean") {
    throw new TypeError("options.failFast must be a boolean");
  }
  if (options.grouping !== undefined) validateGrouping(options.grouping, "options.grouping");
  if (options.format !== undefined && !OUTPUT_FORMATS.has(options.format)) {
    throw new TypeError(`options.format must be one of: ${[...OUTPUT_FORMATS].join(", ")}`);
  }

  const requestedCheckers = options.checkers ?? invocation?.checkers;
  const selectedNames = new Set(requestedCheckers ?? Object.keys(config.checkers));
  const selectedRegistrations = Object.entries(config.checkers).filter(([name]) =>
    selectedNames.has(name),
  );

  const targets = new Map();
  for (const [, registration] of selectedRegistrations) {
    if (!targets.has(registration.target)) {
      targets.set(registration.target, config.targets[registration.target].mode ?? "full");
    }
  }
  if (selectedRegistrations.length > 0) {
    applyTargetSelections(targets, invocation?.targets);
    applyTargetSelections(targets, options.targets);
  }

  const checkers = await Promise.all(
    selectedRegistrations.map(async ([name, registration]) => {
      const loaded = await loadChecker(registration.module, cwd);
      if (loaded.definition.name !== name) {
        throw new Error(
          `Checker registration "${name}" loaded module name "${loaded.definition.name}"`,
        );
      }

      let params;
      try {
        params = resolveCheckerParams(
          loaded.definition.parameters,
          registration.params,
          paramsForChecker(profile?.params, name),
          paramsForChecker(invocation?.params, name),
          paramsForChecker(options.params, name),
        );
      } catch (error) {
        throw new Error(`Invalid parameters for checker "${name}": ${errorMessage(error)}`, {
          cause: error,
        });
      }

      return {
        name,
        module: registration.module,
        target: registration.target,
        params,
        definition: loaded.definition,
        sourceHash: loaded.sourceHash,
      };
    }),
  );

  return {
    checkers,
    targets: Object.fromEntries(targets),
    params: Object.fromEntries(checkers.map((checker) => [checker.name, checker.params])),
    failFast: options.failFast ?? profile?.failFast ?? false,
    grouping: options.grouping ?? profile?.grouping ?? "auto",
    format: options.format ?? profile?.format ?? "agent",
    invocation: invocationName,
  };
}
