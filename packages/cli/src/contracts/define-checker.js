import { isPlainObject, validateParameterDefinitions } from "./parameters.js";

const CHECKER_FIELDS = new Set([
  "name",
  "description",
  "doc",
  "parameters",
  "prepare",
  "run",
  "dispose",
  "children",
  "familyType",
  "isolation",
]);

const FAMILY_TYPES = new Set(["group", "relationship"]);
const ISOLATION_MODES = new Set(["worker", "process", "inline"]);

function assertNonEmptyString(value, path) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

function validateChildren(children, parentName, path) {
  if (children === undefined) return 0;

  const entries = [];
  if (Array.isArray(children)) {
    if (children.length === 0) {
      throw new TypeError(`${path} must not be empty when provided`);
    }
    for (let index = 0; index < children.length; index += 1) {
      const child = defineChecker(children[index], `${path}[${index}]`);
      const localName = child.name.startsWith(`${parentName}/`)
        ? child.name.slice(parentName.length + 1)
        : child.name;
      entries.push(localName);
    }
  } else if (isPlainObject(children)) {
    const keys = Object.keys(children);
    if (keys.length === 0) {
      throw new TypeError(`${path} must not be empty when provided`);
    }
    for (const [key, rawChild] of Object.entries(children)) {
      assertNonEmptyString(key, `${path} key`);
      const child = defineChecker(rawChild, `${path}.${key}`);
      const expectedLocal = child.name.startsWith(`${parentName}/`)
        ? child.name.slice(parentName.length + 1)
        : child.name;
      if (expectedLocal !== key) {
        throw new TypeError(
          `Child registration "${key}" at ${path} does not match child name "${child.name}"`,
        );
      }
      entries.push(key);
    }
  } else {
    throw new TypeError(`${path} must be an array or plain object of checker descriptors`);
  }

  const seen = new Set();
  for (const localName of entries) {
    if (seen.has(localName)) {
      throw new TypeError(`Duplicate child checker "${localName}" at ${path}`);
    }
    seen.add(localName);
  }

  return entries.length;
}

export function defineChecker(checker, path = "Checker") {
  if (!isPlainObject(checker)) throw new TypeError(`${path} must be a plain object`);

  for (const key of Object.keys(checker)) {
    if (!CHECKER_FIELDS.has(key)) throw new TypeError(`Unknown checker field "${key}" at ${path}`);
  }

  assertNonEmptyString(checker.name, `${path} name`);
  assertNonEmptyString(checker.description, `${path} description`);

  if (checker.doc !== undefined && typeof checker.doc !== "string") {
    throw new TypeError(`${path} doc must be a string`);
  }
  if (checker.familyType !== undefined && !FAMILY_TYPES.has(checker.familyType)) {
    throw new TypeError(`${path} familyType must be one of: ${[...FAMILY_TYPES].join(", ")}`);
  }
  if (checker.isolation !== undefined && !ISOLATION_MODES.has(checker.isolation)) {
    throw new TypeError(`${path} isolation must be one of: ${[...ISOLATION_MODES].join(", ")}`);
  }

  const childCount = validateChildren(checker.children, checker.name, `${path}.children`);
  const hasChildren = childCount > 0;

  if (!hasChildren && checker.familyType !== undefined) {
    throw new TypeError(`${path} familyType requires non-empty children`);
  }
  if (!hasChildren && typeof checker.run !== "function") {
    throw new TypeError(`${path} run must be a function`);
  }
  if (checker.run !== undefined && typeof checker.run !== "function") {
    throw new TypeError(`${path} run must be a function`);
  }
  if (checker.prepare !== undefined && typeof checker.prepare !== "function") {
    throw new TypeError(`${path} prepare must be a function`);
  }
  if (checker.dispose !== undefined && typeof checker.dispose !== "function") {
    throw new TypeError(`${path} dispose must be a function`);
  }

  validateParameterDefinitions(checker.parameters, `${path}.parameters`);
  return checker;
}
