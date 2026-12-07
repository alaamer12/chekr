import { isPlainObject } from "./parameters.js";

const CONFIG_FIELDS = new Set([
  "targets",
  "checkers",
  "profiles",
  "invocations",
  "concurrency",
  "isolation",
]);
const TARGET_FIELDS = new Set(["root", "mode", "include", "exclude", "gitignore"]);
const REGISTRATION_FIELDS = new Set(["module", "target", "params", "isolation", "children"]);
const CHILD_REGISTRATION_FIELDS = new Set(["enabled", "target", "params", "isolation"]);
const PROFILE_FIELDS = new Set([
  "failFast",
  "grouping",
  "format",
  "params",
  "concurrency",
  "isolation",
]);
const INVOCATION_FIELDS = new Set([
  "profile",
  "checkers",
  "targets",
  "params",
  "concurrency",
  "isolation",
]);
const TARGET_MODES = new Set(["full", "changed", "staged"]);
const GROUPING_FIELDS = new Set(["rule", "fixStrategy", "checker", "severity"]);
const OUTPUT_FORMATS = new Set(["agent", "terminal"]);
const ISOLATION_MODES = new Set(["worker", "process", "inline"]);

function hasOwn(value, key) {
  return Object.hasOwn(value, key);
}

function assertRecord(value, path) {
  if (!isPlainObject(value)) throw new TypeError(`${path} must be a plain object`);
}

function assertAllowedFields(value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`Unknown field "${key}" at ${path}`);
  }
}

function assertNonEmptyString(value, path) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

function assertTargetMode(value, path) {
  if (!TARGET_MODES.has(value)) {
    throw new TypeError(`${path} must be one of: ${[...TARGET_MODES].join(", ")}`);
  }
}

export function assertConcurrency(value, path) {
  if (value === "auto") return;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${path} must be "auto" or a positive safe integer`);
  }
}

export function assertIsolation(value, path) {
  if (!ISOLATION_MODES.has(value)) {
    throw new TypeError(`${path} must be one of: ${[...ISOLATION_MODES].join(", ")}`);
  }
}

function assertStringArray(value, path) {
  if (!Array.isArray(value)) throw new TypeError(`${path} must be an array of strings`);
  for (let index = 0; index < value.length; index += 1) {
    if (!hasOwn(value, index) || typeof value[index] !== "string") {
      throw new TypeError(`${path} must be an array of strings`);
    }
  }
}

function validateGrouping(grouping, path) {
  if (grouping === "auto" || grouping === "none") return;
  assertRecord(grouping, path);
  assertAllowedFields(grouping, new Set(["by"]), path);
  if (!GROUPING_FIELDS.has(grouping.by)) {
    throw new TypeError(`${path}.by must be one of: ${[...GROUPING_FIELDS].join(", ")}`);
  }
}

function validateTargets(targets) {
  assertRecord(targets, "targets");

  for (const [name, target] of Object.entries(targets)) {
    const path = `targets.${name}`;
    assertNonEmptyString(name, "Target name");
    assertRecord(target, path);
    assertAllowedFields(target, TARGET_FIELDS, path);

    if (target.root !== undefined && typeof target.root !== "string") {
      throw new TypeError(`${path}.root must be a string`);
    }
    if (target.mode !== undefined) assertTargetMode(target.mode, `${path}.mode`);
    if (target.include !== undefined) assertStringArray(target.include, `${path}.include`);
    if (target.exclude !== undefined) assertStringArray(target.exclude, `${path}.exclude`);
    if (
      target.gitignore !== undefined &&
      typeof target.gitignore !== "boolean" &&
      typeof target.gitignore !== "string"
    ) {
      throw new TypeError(`${path}.gitignore must be a boolean or string`);
    }
  }
}

function validateRawParams(params, path) {
  assertRecord(params, path);
}

function isKnownCheckerReference(reference, checkerNames) {
  if (checkerNames.has(reference)) return true;
  const slashIndex = reference.indexOf("/");
  if (slashIndex <= 0 || slashIndex === reference.length - 1) return false;
  return checkerNames.has(reference.slice(0, slashIndex));
}

function validateCheckerParamMap(params, path, checkerNames) {
  assertRecord(params, path);
  for (const [checkerName, checkerParams] of Object.entries(params)) {
    assertNonEmptyString(checkerName, `${path} checker name`);
    if (!isKnownCheckerReference(checkerName, checkerNames)) {
      throw new TypeError(`Unknown checker "${checkerName}" referenced at ${path}`);
    }
    validateRawParams(checkerParams, `${path}.${checkerName}`);
  }
}

function validateChildRegistrations(children, targets, path) {
  assertRecord(children, path);
  for (const [childName, childConfig] of Object.entries(children)) {
    const childPath = `${path}.${childName}`;
    assertNonEmptyString(childName, `${path} child name`);
    assertRecord(childConfig, childPath);
    assertAllowedFields(childConfig, CHILD_REGISTRATION_FIELDS, childPath);

    if (childConfig.enabled !== undefined && typeof childConfig.enabled !== "boolean") {
      throw new TypeError(`${childPath}.enabled must be a boolean`);
    }
    if (childConfig.target !== undefined) {
      assertNonEmptyString(childConfig.target, `${childPath}.target`);
      if (!hasOwn(targets, childConfig.target)) {
        throw new TypeError(`Unknown target "${childConfig.target}" referenced by ${childPath}.target`);
      }
    }
    if (childConfig.isolation !== undefined) {
      assertIsolation(childConfig.isolation, `${childPath}.isolation`);
    }
    if (childConfig.params !== undefined) {
      validateRawParams(childConfig.params, `${childPath}.params`);
    }
  }
}

function validateCheckers(checkers, targets) {
  assertRecord(checkers, "checkers");

  for (const [name, registration] of Object.entries(checkers)) {
    const path = `checkers.${name}`;
    assertNonEmptyString(name, "Checker name");
    if (name.includes("/")) {
      throw new TypeError(`Top-level checker name "${name}" must not contain "/"`);
    }
    assertRecord(registration, path);
    assertAllowedFields(registration, REGISTRATION_FIELDS, path);
    assertNonEmptyString(registration.module, `${path}.module`);
    assertNonEmptyString(registration.target, `${path}.target`);

    if (!hasOwn(targets, registration.target)) {
      throw new TypeError(`Unknown target "${registration.target}" referenced by ${path}.target`);
    }
    if (registration.isolation !== undefined) {
      assertIsolation(registration.isolation, `${path}.isolation`);
    }
    if (registration.params !== undefined) validateRawParams(registration.params, `${path}.params`);
    if (registration.children !== undefined) {
      validateChildRegistrations(registration.children, targets, `${path}.children`);
    }
  }
}

function validateProfiles(profiles, checkerNames) {
  if (profiles === undefined) return;
  assertRecord(profiles, "profiles");

  for (const [name, profile] of Object.entries(profiles)) {
    const path = `profiles.${name}`;
    assertNonEmptyString(name, "Profile name");
    assertRecord(profile, path);
    assertAllowedFields(profile, PROFILE_FIELDS, path);

    if (profile.failFast !== undefined && typeof profile.failFast !== "boolean") {
      throw new TypeError(`${path}.failFast must be a boolean`);
    }
    if (profile.grouping !== undefined) validateGrouping(profile.grouping, `${path}.grouping`);
    if (profile.format !== undefined && !OUTPUT_FORMATS.has(profile.format)) {
      throw new TypeError(`${path}.format must be one of: ${[...OUTPUT_FORMATS].join(", ")}`);
    }
    if (profile.concurrency !== undefined) {
      assertConcurrency(profile.concurrency, `${path}.concurrency`);
    }
    if (profile.isolation !== undefined) {
      assertIsolation(profile.isolation, `${path}.isolation`);
    }
    if (profile.params !== undefined) {
      validateCheckerParamMap(profile.params, `${path}.params`, checkerNames);
    }
  }
}

function validateInvocations(invocations, targets, checkerNames, profiles) {
  if (invocations === undefined) return;
  assertRecord(invocations, "invocations");

  for (const [name, invocation] of Object.entries(invocations)) {
    const path = `invocations.${name}`;
    assertNonEmptyString(name, "Invocation name");
    assertRecord(invocation, path);
    assertAllowedFields(invocation, INVOCATION_FIELDS, path);

    if (invocation.profile !== undefined) {
      assertNonEmptyString(invocation.profile, `${path}.profile`);
      if (!profiles || !hasOwn(profiles, invocation.profile)) {
        throw new TypeError(
          `Unknown profile "${invocation.profile}" referenced by ${path}.profile`,
        );
      }
    }

    if (invocation.checkers !== undefined) {
      if (!Array.isArray(invocation.checkers)) {
        throw new TypeError(`${path}.checkers must be an array of checker names`);
      }
      const selected = new Set();
      for (const checkerName of invocation.checkers) {
        assertNonEmptyString(checkerName, `${path}.checkers entry`);
        if (!isKnownCheckerReference(checkerName, checkerNames)) {
          throw new TypeError(`Unknown checker "${checkerName}" referenced by ${path}.checkers`);
        }
        if (selected.has(checkerName)) {
          throw new TypeError(`Duplicate checker "${checkerName}" at ${path}.checkers`);
        }
        selected.add(checkerName);
      }
    }

    if (invocation.targets !== undefined) {
      assertRecord(invocation.targets, `${path}.targets`);
      for (const [targetName, mode] of Object.entries(invocation.targets)) {
        assertNonEmptyString(targetName, `${path}.targets entry`);
        if (!hasOwn(targets, targetName)) {
          throw new TypeError(`Unknown target "${targetName}" referenced by ${path}.targets`);
        }
        assertTargetMode(mode, `${path}.targets.${targetName}`);
      }
    }

    if (invocation.concurrency !== undefined) {
      assertConcurrency(invocation.concurrency, `${path}.concurrency`);
    }
    if (invocation.isolation !== undefined) {
      assertIsolation(invocation.isolation, `${path}.isolation`);
    }
    if (invocation.params !== undefined) {
      validateCheckerParamMap(invocation.params, `${path}.params`, checkerNames);
    }
  }
}

export function defineConfig(config) {
  if (!isPlainObject(config)) throw new TypeError("Config must be a plain object");
  assertAllowedFields(config, CONFIG_FIELDS, "config");
  if (!hasOwn(config, "targets")) throw new TypeError("Config targets are required");
  if (!hasOwn(config, "checkers")) throw new TypeError("Config checkers are required");

  if (config.concurrency !== undefined) {
    assertConcurrency(config.concurrency, "config.concurrency");
  }
  if (config.isolation !== undefined) {
    assertIsolation(config.isolation, "config.isolation");
  }

  validateTargets(config.targets);
  validateCheckers(config.checkers, config.targets);

  const checkerNames = new Set(Object.keys(config.checkers));
  validateProfiles(config.profiles, checkerNames);
  validateInvocations(config.invocations, config.targets, checkerNames, config.profiles);

  return config;
}
