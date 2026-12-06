import { isPlainObject, validateParameterDefinitions } from "./parameters.js";

const CHECKER_FIELDS = new Set(["name", "description", "parameters", "prepare", "run", "dispose"]);

function assertNonEmptyString(value, path) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

export function defineChecker(checker) {
  if (!isPlainObject(checker)) throw new TypeError("Checker must be a plain object");

  for (const key of Object.keys(checker)) {
    if (!CHECKER_FIELDS.has(key)) throw new TypeError(`Unknown checker field "${key}"`);
  }

  assertNonEmptyString(checker.name, "Checker name");
  assertNonEmptyString(checker.description, "Checker description");
  if (typeof checker.run !== "function") throw new TypeError("Checker run must be a function");
  if (checker.prepare !== undefined && typeof checker.prepare !== "function") {
    throw new TypeError("Checker prepare must be a function");
  }
  if (checker.dispose !== undefined && typeof checker.dispose !== "function") {
    throw new TypeError("Checker dispose must be a function");
  }

  validateParameterDefinitions(checker.parameters);
  return checker;
}
