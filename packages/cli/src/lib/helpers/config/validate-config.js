export class ConfigError extends Error {
  /**
   * @param {string} message
   * @param {string} [path]
   */
  constructor(message, path = "") {
    super(message);
    this.name = "ConfigError";
    this.path = path;
  }
}

const REPORTER_TYPES = ["default", "json", "compact"];
const SCAN_MODES = ["full", "changed", "staged"];

/** @type {RegExp} */
const CHECK_ID_PATTERN = /^check_[a-z][a-z0-9_]*$/;
const MAX_SUB_CHECKER_DEPTH = 5;

/**
 * @param {unknown} value
 * @param {string} path
 */
function assertPathLike(value, path) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${path} must be a non-empty path string`, path);
  }
}

/**
 * @param {unknown} value
 * @param {string} path
 */
function assertCheckId(value, path) {
  if (typeof value !== "string" || !CHECK_ID_PATTERN.test(value)) {
    throw new ConfigError(`${path} must match check_<snake_case> (e.g. check_raw_colors)`, path);
  }
}

/**
 * @param {unknown} value
 * @param {string} path
 */
function assertStringOrNull(value, path) {
  if (value !== null && typeof value !== "string") {
    throw new ConfigError(`${path} must be a string or null`, path);
  }
}

/**
 * @param {unknown} value
 * @param {string} path
 */
function assertBoolean(value, path) {
  if (typeof value !== "boolean") {
    throw new ConfigError(`${path} must be a boolean`, path);
  }
}

/**
 * @param {unknown} value
 * @param {string} path
 */
function assertStringArray(value, path) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new ConfigError(`${path} must be an array of strings`, path);
  }
}

/**
 * @param {unknown} step
 * @param {string} path
 */
function validateStepConfig(step, path, depth = 0, siblingIds = new Set()) {
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    throw new ConfigError("Step must be an object", path);
  }

  const record = /** @type {Record<string, unknown>} */ (step);

  if (typeof record.id !== "string" || record.id.trim() === "") {
    throw new ConfigError("Step id must be a non-empty string", `${path}.id`);
  }

  assertCheckId(record.id, `${path}.id`);
  if (siblingIds.has(record.id)) {
    throw new ConfigError(`Duplicate checker id "${record.id}"`, `${path}.id`);
  }
  siblingIds.add(record.id);
  if (depth > MAX_SUB_CHECKER_DEPTH) {
    throw new ConfigError(`Nested checkers may not exceed depth ${MAX_SUB_CHECKER_DEPTH}`, path);
  }

  if (record.step !== undefined) {
    const stepNumber = record.step;
    if (!Number.isInteger(stepNumber) || /** @type {number} */ (stepNumber) <= 0) {
      throw new ConfigError("step must be a positive integer", `${path}.step`);
    }
  }

  if (record.enabled !== undefined) {
    assertBoolean(record.enabled, `${path}.enabled`);
  }

  if (record.include !== undefined) {
    assertStringArray(record.include, `${path}.include`);
  }

  if (record.exclude !== undefined) {
    assertStringArray(record.exclude, `${path}.exclude`);
  }

  if (record.gitignore !== undefined) {
    assertStringOrNull(record.gitignore, `${path}.gitignore`);
  }

  if (record.extensions !== undefined) {
    assertStringArray(record.extensions, `${path}.extensions`);
  }

  if (record.scope !== undefined) {
    assertStringArray(record.scope, `${path}.scope`);
  }

  if (
    record.ignoreMarker !== undefined &&
    (typeof record.ignoreMarker !== "string" || record.ignoreMarker.trim() === "")
  ) {
    throw new ConfigError("ignoreMarker must be a non-empty string", `${path}.ignoreMarker`);
  }

  if (record.bail !== undefined) {
    assertBoolean(record.bail, `${path}.bail`);
  }

  if (record.concurrency !== undefined) {
    const concurrency = record.concurrency;
    if (!Number.isInteger(concurrency) || /** @type {number} */ (concurrency) <= 0) {
      throw new ConfigError("concurrency must be a positive integer", `${path}.concurrency`);
    }
  }

  if (
    record.options !== undefined &&
    (typeof record.options !== "object" || record.options === null || Array.isArray(record.options))
  ) {
    throw new ConfigError("options must be an object", `${path}.options`);
  }

  if (record.parallel_family !== undefined) {
    assertBoolean(record.parallel_family, `${path}.parallel_family`);
  }
  if (record.subCheckers !== undefined) {
    if (!Array.isArray(record.subCheckers)) {
      throw new ConfigError("subCheckers must be an array", `${path}.subCheckers`);
    }
    const childIds = new Set();
    record.subCheckers.forEach((child, index) => {
      validateStepConfig(child, `${path}.subCheckers[${index}]`, depth + 1, childIds);
    });
  }
}

/**
 * Validate a Chekr config object.
 * @param {unknown} config
 * @returns {Record<string, unknown>}
 */
export function validateConfig(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new ConfigError("Config must be an object", "");
  }

  const record = /** @type {Record<string, unknown>} */ (config);

  for (const field of ["checksDir", "fixesDir", "scanPath", "cacheDir"]) {
    if (record[field] !== undefined) {
      assertPathLike(record[field], field);
    }
  }

  if (record.ignoreMarker !== undefined) {
    if (typeof record.ignoreMarker !== "string" || record.ignoreMarker.trim() === "") {
      throw new ConfigError("ignoreMarker must be a non-empty string", "ignoreMarker");
    }
  }

  if (record.reportFile !== undefined) {
    assertStringOrNull(record.reportFile, "reportFile");
  }

  if (record.gitignore !== undefined) {
    assertStringOrNull(record.gitignore, "gitignore");
  }

  if (record.include !== undefined) {
    assertStringArray(record.include, "include");
  }

  if (record.exclude !== undefined) {
    assertStringArray(record.exclude, "exclude");
  }

  for (const field of ["bail", "parallel", "verbose", "cache"]) {
    if (record[field] !== undefined) {
      assertBoolean(record[field], field);
    }
  }

  if (record.concurrency !== undefined) {
    const concurrency = record.concurrency;
    if (!Number.isInteger(concurrency) || /** @type {number} */ (concurrency) <= 0) {
      throw new ConfigError("concurrency must be a positive integer", "concurrency");
    }
  }

  if (record.reporter !== undefined) {
    if (!REPORTER_TYPES.includes(/** @type {string} */ (record.reporter))) {
      throw new ConfigError(`reporter must be one of: ${REPORTER_TYPES.join(", ")}`, "reporter");
    }
  }

  if (record.scanMode !== undefined) {
    if (!SCAN_MODES.includes(/** @type {string} */ (record.scanMode))) {
      throw new ConfigError(`scanMode must be one of: ${SCAN_MODES.join(", ")}`, "scanMode");
    }
  }

  if (record.marketplace !== undefined) {
    if (
      typeof record.marketplace !== "object" ||
      record.marketplace === null ||
      Array.isArray(record.marketplace)
    ) {
      throw new ConfigError("marketplace must be an object", "marketplace");
    }
    const mp = /** @type {Record<string, unknown>} */ (record.marketplace);
    if (mp.repository !== undefined) {
      if (typeof mp.repository !== "string" || mp.repository.trim() === "") {
        throw new ConfigError(
          "marketplace.repository must be a non-empty string",
          "marketplace.repository",
        );
      }
    }
    if (mp.branch !== undefined) {
      if (typeof mp.branch !== "string" || mp.branch.trim() === "") {
        throw new ConfigError(
          "marketplace.branch must be a non-empty string",
          "marketplace.branch",
        );
      }
    }
    if (mp.publish !== undefined) {
      if (typeof mp.publish !== "object" || mp.publish === null || Array.isArray(mp.publish)) {
        throw new ConfigError("marketplace.publish must be an object", "marketplace.publish");
      }
      // Shallow validation here, full validation happens in publish command
      for (const [id, _meta] of Object.entries(mp.publish)) {
        if (!id.startsWith("check_")) {
          throw new ConfigError(
            `marketplace.publish key "${id}" must start with "check_"`,
            `marketplace.publish.${id}`,
          );
        }
      }
    }
  }

  if (record.analysis !== undefined) {
    if (
      typeof record.analysis !== "object" ||
      record.analysis === null ||
      Array.isArray(record.analysis)
    ) {
      throw new ConfigError("analysis must be an object", "analysis");
    }
    const analysis = /** @type {Record<string, unknown>} */ (record.analysis);
    if (analysis.retention !== undefined) {
      if (
        typeof analysis.retention !== "object" ||
        analysis.retention === null ||
        Array.isArray(analysis.retention)
      ) {
        throw new ConfigError("analysis.retention must be an object", "analysis.retention");
      }
      const retention = /** @type {Record<string, unknown>} */ (analysis.retention);
      if (
        retention.maxDays !== undefined &&
        (!Number.isInteger(retention.maxDays) || /** @type {number} */ (retention.maxDays) <= 0)
      ) {
        throw new ConfigError(
          "analysis.retention.maxDays must be a positive integer",
          "analysis.retention.maxDays",
        );
      }
      if (
        retention.maxRecords !== undefined &&
        (!Number.isInteger(retention.maxRecords) ||
          /** @type {number} */ (retention.maxRecords) <= 0)
      ) {
        throw new ConfigError(
          "analysis.retention.maxRecords must be a positive integer",
          "analysis.retention.maxRecords",
        );
      }
    }
    if (analysis.keepAggregates !== undefined && typeof analysis.keepAggregates !== "boolean") {
      throw new ConfigError("analysis.keepAggregates must be a boolean", "analysis.keepAggregates");
    }
  }

  if (record.steps !== undefined) {
    if (!Array.isArray(record.steps)) {
      throw new ConfigError("steps must be an array", "steps");
    }

    record.steps.forEach((step, index) => {
      validateStepConfig(step, `steps[${index}]`);
    });
  }

  return record;
}
