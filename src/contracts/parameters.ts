import {
  assertNever,
  cloneJsonValue,
  isFiniteNumber,
  isJsonValue,
  isParameterType,
  isPlainObject,
  type OpaqueRecord,
  PARAMETER_TYPES,
  type ParameterDefinition,
  type ParameterDefinitionMap,
  type ParameterValue,
  type RawParameterBag,
  type ResolvedParameterBag,
} from "../types/index.ts";

export { isPlainObject };

function hasOwn(value: object, key: string): boolean {
  return Object.hasOwn(value, key);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertParameterType(
  definition: ParameterDefinition,
  value: unknown,
  path: string,
): asserts value is ParameterValue {
  let valid: boolean;
  switch (definition.type) {
    case "string":
      valid = typeof value === "string";
      break;
    case "number":
      valid = isFiniteNumber(value);
      break;
    case "boolean":
      valid = typeof value === "boolean";
      break;
    case "json":
      valid = isJsonValue(value);
      break;
    default:
      assertNever(definition, `Unsupported parameter type at ${path}`);
  }

  if (!valid) {
    const expected = definition.type === "number" ? "a finite number" : definition.type;
    throw new TypeError(`${path} must be ${expected}`);
  }
}

export function validateParameterDefinitions(
  definitions: unknown,
  path = "parameters",
): ParameterDefinitionMap | undefined {
  if (definitions === undefined) return undefined;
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

    if (!isParameterType(definition["type"])) {
      throw new TypeError(`${parameterPath}.type must be one of: ${PARAMETER_TYPES.join(", ")}`);
    }
    if (definition["description"] !== undefined && typeof definition["description"] !== "string") {
      throw new TypeError(`${parameterPath}.description must be a string`);
    }
    if (definition["validate"] !== undefined && typeof definition["validate"] !== "function") {
      throw new TypeError(`${parameterPath}.validate must be a function`);
    }
    if (hasOwn(definition, "default")) {
      assertParameterType(
        definition as unknown as ParameterDefinition,
        definition["default"],
        `${parameterPath}.default`,
      );
    }
  }

  return definitions as unknown as ParameterDefinitionMap;
}

export function resolveCheckerParams(
  definitions: ParameterDefinitionMap = {},
  ...layers: readonly (RawParameterBag | undefined)[]
): ResolvedParameterBag {
  validateParameterDefinitions(definitions);

  const validatedLayers = layers.map((layer, index): RawParameterBag | undefined => {
    if (layer === undefined) return undefined;
    if (!isPlainObject(layer)) {
      throw new TypeError(`Parameter layer ${index} must be a plain object`);
    }

    for (const [name, value] of Object.entries(layer)) {
      const def = hasOwn(definitions, name) ? definitions[name] : undefined;
      if (def === undefined) throw new TypeError(`Unknown parameter "${name}"`);
      assertParameterType(def, value, `Parameter "${name}"`);
    }
    return layer;
  });

  const resolved = new Map<string, ParameterValue>();
  for (const [name, definition] of Object.entries(definitions)) {
    if (hasOwn(definition, "default") && definition.default !== undefined) {
      resolved.set(name, cloneJsonValue(definition.default, `parameters.${name}.default`));
    }

    for (const layer of validatedLayers) {
      if (layer !== undefined && hasOwn(layer, name)) {
        const layerValue = layer[name];
        if (layerValue !== undefined) {
          resolved.set(name, layerValue as ParameterValue);
        }
      }
    }
  }

  for (const [name, value] of resolved) {
    const def = definitions[name];
    const validator = def?.validate as ((val: ParameterValue) => void) | undefined;
    if (validator === undefined) continue;

    try {
      validator(value);
    } catch (error) {
      throw new Error(`Parameter "${name}" validation failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }

  return Object.fromEntries(resolved) as ResolvedParameterBag;
}

export function coerceParameterValue(
  definition: ParameterDefinition,
  rawValue: string,
): ParameterValue {
  validateParameterDefinitions({ value: definition });
  if (typeof rawValue !== "string") {
    throw new TypeError("Raw parameter value must be a string");
  }

  let value: unknown;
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
        value = JSON.parse(rawValue) as unknown;
      } catch (error) {
        throw new TypeError(`Parameter must be valid JSON: ${errorMessage(error)}`, {
          cause: error,
        });
      }
      break;
    default:
      assertNever(definition, "Unsupported parameter type");
  }

  assertParameterType(definition, value, "Parameter");
  return value;
}

export function asOpaqueRecord(value: unknown, label: string): OpaqueRecord {
  if (!isPlainObject(value)) throw new TypeError(`${label} must be a plain object`);
  return value;
}
