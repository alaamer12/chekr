import {
  type ChekrConfig,
  type ConcurrencySetting,
  EXPLICIT_GROUPING_MODES,
  ISOLATION_MODES,
  type IsolationMode,
  isExplicitGroupingMode,
  isIsolationMode,
  isNonEmptyString,
  isOutputFormat,
  isPlainObject,
  isTargetMode,
  isWorkerCount,
  type OpaqueRecord,
  OUTPUT_FORMATS,
  TARGET_MODES,
  type TargetMode,
} from "../types/index.ts";

const CONFIG_FIELDS: ReadonlySet<string> = new Set([
  "targets",
  "checkers",
  "profiles",
  "invocations",
  "concurrency",
  "isolation",
  "cache",
  "timeoutMs",
]);
const TARGET_FIELDS: ReadonlySet<string> = new Set([
  "root",
  "mode",
  "include",
  "exclude",
  "gitignore",
]);
const REGISTRATION_FIELDS: ReadonlySet<string> = new Set([
  "module",
  "target",
  "params",
  "isolation",
  "children",
]);
const CHILD_REGISTRATION_FIELDS: ReadonlySet<string> = new Set([
  "enabled",
  "target",
  "params",
  "isolation",
]);
const PROFILE_FIELDS: ReadonlySet<string> = new Set([
  "failFast",
  "grouping",
  "format",
  "params",
  "concurrency",
  "isolation",
]);
const INVOCATION_FIELDS: ReadonlySet<string> = new Set([
  "profile",
  "checkers",
  "targets",
  "params",
  "concurrency",
  "isolation",
]);

function hasOwn(value: object, key: string): boolean {
  return Object.hasOwn(value, key);
}

function assertRecord(value: unknown, path: string): asserts value is OpaqueRecord {
  if (!isPlainObject(value)) throw new TypeError(`${path} must be a plain object`);
}

function assertAllowedFields(
  value: OpaqueRecord,
  allowed: ReadonlySet<string>,
  path: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new TypeError(`Unknown field "${key}" at ${path}`);
  }
}

function assertNonEmptyString(value: unknown, path: string): asserts value is string {
  if (!isNonEmptyString(value)) {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

function assertTargetMode(value: unknown, path: string): asserts value is TargetMode {
  if (!isTargetMode(value)) {
    throw new TypeError(`${path} must be one of: ${TARGET_MODES.join(", ")}`);
  }
}

export function assertConcurrency(
  value: unknown,
  path: string,
): asserts value is ConcurrencySetting {
  if (value === "auto") return;
  if (!isWorkerCount(value)) {
    throw new TypeError(`${path} must be "auto" or a positive safe integer`);
  }
}

export function assertIsolation(value: unknown, path: string): asserts value is IsolationMode {
  if (!isIsolationMode(value)) {
    throw new TypeError(`${path} must be one of: ${ISOLATION_MODES.join(", ")}`);
  }
}

function assertStringArray(value: unknown, path: string): asserts value is readonly string[] {
  if (!Array.isArray(value)) throw new TypeError(`${path} must be an array of strings`);
  for (let index = 0; index < value.length; index += 1) {
    if (!hasOwn(value, String(index)) || typeof value[index] !== "string") {
      throw new TypeError(`${path} must be an array of strings`);
    }
  }
}

function validateGrouping(grouping: unknown, path: string): void {
  if (grouping === "auto" || grouping === "none") return;
  assertRecord(grouping, path);
  assertAllowedFields(grouping, new Set(["by"]), path);
  if (!isExplicitGroupingMode(grouping["by"])) {
    throw new TypeError(`${path}.by must be one of: ${EXPLICIT_GROUPING_MODES.join(", ")}`);
  }
}

function validateTargets(targets: unknown): OpaqueRecord {
  assertRecord(targets, "targets");

  for (const [name, target] of Object.entries(targets)) {
    const path = `targets.${name}`;
    assertNonEmptyString(name, "Target name");
    assertRecord(target, path);
    assertAllowedFields(target, TARGET_FIELDS, path);

    if (target["root"] !== undefined && typeof target["root"] !== "string") {
      throw new TypeError(`${path}.root must be a string`);
    }
    if (target["mode"] !== undefined) assertTargetMode(target["mode"], `${path}.mode`);
    if (target["include"] !== undefined) assertStringArray(target["include"], `${path}.include`);
    if (target["exclude"] !== undefined) assertStringArray(target["exclude"], `${path}.exclude`);
    if (
      target["gitignore"] !== undefined &&
      typeof target["gitignore"] !== "boolean" &&
      typeof target["gitignore"] !== "string"
    ) {
      throw new TypeError(`${path}.gitignore must be a boolean or string`);
    }
  }
  return targets;
}

function isKnownCheckerReference(reference: string, checkerNames: ReadonlySet<string>): boolean {
  if (checkerNames.has(reference)) return true;
  const slashIndex = reference.indexOf("/");
  if (slashIndex <= 0 || slashIndex === reference.length - 1) return false;
  return checkerNames.has(reference.slice(0, slashIndex));
}

function validateCheckerParamMap(
  params: unknown,
  path: string,
  checkerNames: ReadonlySet<string>,
): void {
  assertRecord(params, path);
  for (const [checkerName, checkerParams] of Object.entries(params)) {
    assertNonEmptyString(checkerName, `${path} checker name`);
    if (!isKnownCheckerReference(checkerName, checkerNames)) {
      throw new TypeError(`Unknown checker "${checkerName}" referenced at ${path}`);
    }
    assertRecord(checkerParams, `${path}.${checkerName}`);
  }
}

function validateChildRegistrations(children: unknown, targets: OpaqueRecord, path: string): void {
  assertRecord(children, path);
  for (const [childName, childConfig] of Object.entries(children)) {
    const childPath = `${path}.${childName}`;
    assertNonEmptyString(childName, `${path} child name`);
    assertRecord(childConfig, childPath);
    assertAllowedFields(childConfig, CHILD_REGISTRATION_FIELDS, childPath);

    if (childConfig["enabled"] !== undefined && typeof childConfig["enabled"] !== "boolean") {
      throw new TypeError(`${childPath}.enabled must be a boolean`);
    }
    if (childConfig["target"] !== undefined) {
      assertNonEmptyString(childConfig["target"], `${childPath}.target`);
      if (!hasOwn(targets, childConfig["target"])) {
        throw new TypeError(
          `Unknown target "${childConfig["target"]}" referenced by ${childPath}.target`,
        );
      }
    }
    if (childConfig["isolation"] !== undefined) {
      assertIsolation(childConfig["isolation"], `${childPath}.isolation`);
    }
    if (childConfig["params"] !== undefined) {
      assertRecord(childConfig["params"], `${childPath}.params`);
    }
  }
}

function validateCheckers(checkers: unknown, targets: OpaqueRecord): OpaqueRecord {
  assertRecord(checkers, "checkers");

  for (const [name, registration] of Object.entries(checkers)) {
    const path = `checkers.${name}`;
    assertNonEmptyString(name, "Checker name");
    if (name.includes("/")) {
      throw new TypeError(`Top-level checker name "${name}" must not contain "/"`);
    }
    assertRecord(registration, path);
    assertAllowedFields(registration, REGISTRATION_FIELDS, path);
    assertNonEmptyString(registration["module"], `${path}.module`);
    assertNonEmptyString(registration["target"], `${path}.target`);

    if (!hasOwn(targets, registration["target"])) {
      throw new TypeError(
        `Unknown target "${registration["target"]}" referenced by ${path}.target`,
      );
    }
    if (registration["isolation"] !== undefined) {
      assertIsolation(registration["isolation"], `${path}.isolation`);
    }
    if (registration["params"] !== undefined) {
      assertRecord(registration["params"], `${path}.params`);
    }
    if (registration["children"] !== undefined) {
      validateChildRegistrations(registration["children"], targets, `${path}.children`);
    }
  }
  return checkers;
}

function validateProfiles(
  profiles: unknown,
  checkerNames: ReadonlySet<string>,
): OpaqueRecord | undefined {
  if (profiles === undefined) return undefined;
  assertRecord(profiles, "profiles");

  for (const [name, profile] of Object.entries(profiles)) {
    const path = `profiles.${name}`;
    assertNonEmptyString(name, "Profile name");
    assertRecord(profile, path);
    assertAllowedFields(profile, PROFILE_FIELDS, path);

    if (profile["failFast"] !== undefined && typeof profile["failFast"] !== "boolean") {
      throw new TypeError(`${path}.failFast must be a boolean`);
    }
    if (profile["grouping"] !== undefined)
      validateGrouping(profile["grouping"], `${path}.grouping`);
    if (profile["format"] !== undefined && !isOutputFormat(profile["format"])) {
      throw new TypeError(`${path}.format must be one of: ${OUTPUT_FORMATS.join(", ")}`);
    }
    if (profile["concurrency"] !== undefined) {
      assertConcurrency(profile["concurrency"], `${path}.concurrency`);
    }
    if (profile["isolation"] !== undefined) {
      assertIsolation(profile["isolation"], `${path}.isolation`);
    }
    if (profile["params"] !== undefined) {
      validateCheckerParamMap(profile["params"], `${path}.params`, checkerNames);
    }
  }
  return profiles;
}

function validateInvocations(
  invocations: unknown,
  targets: OpaqueRecord,
  checkerNames: ReadonlySet<string>,
  profiles: OpaqueRecord | undefined,
): void {
  if (invocations === undefined) return;
  assertRecord(invocations, "invocations");

  for (const [name, invocation] of Object.entries(invocations)) {
    const path = `invocations.${name}`;
    assertNonEmptyString(name, "Invocation name");
    assertRecord(invocation, path);
    assertAllowedFields(invocation, INVOCATION_FIELDS, path);

    if (invocation["profile"] !== undefined) {
      assertNonEmptyString(invocation["profile"], `${path}.profile`);
      if (profiles === undefined || !hasOwn(profiles, invocation["profile"])) {
        throw new TypeError(
          `Unknown profile "${invocation["profile"]}" referenced by ${path}.profile`,
        );
      }
    }

    if (invocation["checkers"] !== undefined) {
      if (!Array.isArray(invocation["checkers"])) {
        throw new TypeError(`${path}.checkers must be an array of checker names`);
      }
      const selected = new Set<string>();
      for (const checkerName of invocation["checkers"]) {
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

    if (invocation["targets"] !== undefined) {
      assertRecord(invocation["targets"], `${path}.targets`);
      for (const [targetName, mode] of Object.entries(invocation["targets"])) {
        assertNonEmptyString(targetName, `${path}.targets entry`);
        if (!hasOwn(targets, targetName)) {
          throw new TypeError(`Unknown target "${targetName}" referenced by ${path}.targets`);
        }
        assertTargetMode(mode, `${path}.targets.${targetName}`);
      }
    }

    if (invocation["concurrency"] !== undefined) {
      assertConcurrency(invocation["concurrency"], `${path}.concurrency`);
    }
    if (invocation["isolation"] !== undefined) {
      assertIsolation(invocation["isolation"], `${path}.isolation`);
    }
    if (invocation["params"] !== undefined) {
      validateCheckerParamMap(invocation["params"], `${path}.params`, checkerNames);
    }
  }
}

export function validateConfigRuntime(config: unknown): ChekrConfig {
  if (!isPlainObject(config)) throw new TypeError("Config must be a plain object");
  assertAllowedFields(config, CONFIG_FIELDS, "config");
  if (!hasOwn(config, "targets")) throw new TypeError("Config targets are required");
  if (!hasOwn(config, "checkers")) throw new TypeError("Config checkers are required");

  if (config["concurrency"] !== undefined) {
    assertConcurrency(config["concurrency"], "config.concurrency");
  }
  if (config["isolation"] !== undefined) {
    assertIsolation(config["isolation"], "config.isolation");
  }
  if (config["cache"] !== undefined && typeof config["cache"] !== "boolean") {
    throw new TypeError("config.cache must be a boolean");
  }
  if (
    config["timeoutMs"] !== undefined &&
    (typeof config["timeoutMs"] !== "number" ||
      !Number.isFinite(config["timeoutMs"]) ||
      config["timeoutMs"] <= 0)
  ) {
    throw new TypeError("config.timeoutMs must be a positive number");
  }

  const targets = validateTargets(config["targets"]);
  const checkers = validateCheckers(config["checkers"], targets);

  const checkerNames = new Set(Object.keys(checkers));
  const profiles = validateProfiles(config["profiles"], checkerNames);
  validateInvocations(config["invocations"], targets, checkerNames, profiles);

  return config as unknown as ChekrConfig;
}

export function defineConfig<const TConfig extends ChekrConfig>(config: TConfig): TConfig {
  validateConfigRuntime(config);
  return config;
}
