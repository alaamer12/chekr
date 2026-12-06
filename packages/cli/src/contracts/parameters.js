const PARAMETER_TYPES = new Set(["string", "number", "boolean", "json"]);

export function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOwn(value, key) {
  return Object.hasOwn(value, key);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function isJsonValue(value, ancestors = new Set()) {
  if (value === null) return true;

  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  if (ancestors.has(value)) return false;

  ancestors.add(value);
  let valid;
  if (Array.isArray(value)) {
    valid = true;
    for (let index = 0; index < value.length; index += 1) {
      if (!hasOwn(value, index) || !isJsonValue(value[index], ancestors)) {
        valid = false;
        break;
      }
    }
  } else if (isPlainObject(value)) {
    valid = Object.keys(value).every((key) => isJsonValue(value[key], ancestors));
  } else {
    valid = false;
  }
  ancestors.delete(value);
  return valid;
}

function cloneJsonValue(value) {
  if (Array.isArray(value)) return value.map(cloneJsonValue);
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneJsonValue(item)]),
    );
  }
  return value;
}

function assertParameterType(definition, value, path) {
  let valid;
  switch (definition.type) {
    case "string":
      valid = typeof value === "string";
      break;
    case "number":
      valid = typeof value === "number" && Number.isFinite(value);
      break;
    case "boolean":
      valid = typeof value === "boolean";
      break;
    case "json":
      valid = isJsonValue(value);
      break;
    default:
      valid = false;
  }

  if (!valid) {
    const expected = definition.type === "number" ? "a finite number" : definition.type;
    throw new TypeError(`${path} must be ${expected}`);
  }
}

export function validateParameterDefinitions(definitions, path = "parameters") {
  if (definitions === undefined) return definitions;
  if (!isPlainObject(definitions)) throw new TypeError(`${path} must be a plain object`);

  for (const [name, definition] of Object.entries(definitions)) {
    const parameterPath = `${path}.${name}`;
    if (name.trim() === "") throw new TypeError(`${path} contains an empty parameter name`);
    if (!isPlainObject(definition)) throw new TypeError(`${parameterPath} must be a plain object`);

    for (const key of Object.keys(definition)) {
      if (!["type", "default", "description", "validate"].includes(key)) {
        throw new TypeError(`Unknown field "${key}" at ${parameterPath}`);
      }
    }

    if (!PARAMETER_TYPES.has(definition.type)) {
      throw new TypeError(
        `${parameterPath}.type must be one of: ${[...PARAMETER_TYPES].join(", ")}`,
      );
    }
    if (definition.description !== undefined && typeof definition.description !== "string") {
      throw new TypeError(`${parameterPath}.description must be a string`);
    }
    if (definition.validate !== undefined && typeof definition.validate !== "function") {
      throw new TypeError(`${parameterPath}.validate must be a function`);
    }
    if (hasOwn(definition, "default")) {
      assertParameterType(definition, definition.default, `${parameterPath}.default`);
    }
  }

  return definitions;
}

export function resolveCheckerParams(definitions = {}, ...layers) {
  validateParameterDefinitions(definitions);

  const validatedLayers = layers.map((layer, index) => {
    if (layer === undefined) return undefined;
    if (!isPlainObject(layer)) {
      throw new TypeError(`Parameter layer ${index} must be a plain object`);
    }

    for (const [name, value] of Object.entries(layer)) {
      if (!hasOwn(definitions, name)) throw new TypeError(`Unknown parameter "${name}"`);
      assertParameterType(definitions[name], value, `Parameter "${name}"`);
    }
    return layer;
  });

  const resolved = new Map();
  for (const [name, definition] of Object.entries(definitions)) {
    if (hasOwn(definition, "default")) {
      resolved.set(name, cloneJsonValue(definition.default));
    }

    for (const layer of validatedLayers) {
      if (layer && hasOwn(layer, name)) resolved.set(name, layer[name]);
    }
  }

  for (const [name, value] of resolved) {
    const validator = definitions[name].validate;
    if (!validator) continue;

    try {
      validator(value);
    } catch (error) {
      throw new Error(`Parameter "${name}" validation failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }

  return Object.fromEntries(resolved);
}

export function coerceParameterValue(definition, rawValue) {
  validateParameterDefinitions({ value: definition });
  if (typeof rawValue !== "string") {
    throw new TypeError("Raw parameter value must be a string");
  }

  let value;
  switch (definition.type) {
    case "string":
      value = rawValue;
      break;
    case "number": {
      const trimmed = rawValue.trim();
      if (trimmed === "") throw new TypeError("Parameter must be a finite number");
      value = Number(trimmed);
      break;
    }
    case "boolean": {
      const normalized = rawValue.trim().toLowerCase();
      if (normalized !== "true" && normalized !== "false") {
        throw new TypeError('Parameter must be "true" or "false"');
      }
      value = normalized === "true";
      break;
    }
    case "json":
      try {
        value = JSON.parse(rawValue);
      } catch (error) {
        throw new TypeError(`Parameter must be valid JSON: ${errorMessage(error)}`, {
          cause: error,
        });
      }
      break;
    default:
      throw new TypeError(`Unsupported parameter type: ${definition.type}`);
  }

  assertParameterType(definition, value, "Parameter");
  return value;
}
