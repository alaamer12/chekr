import { coerceParameterValue } from "../contracts/parameters.js";
import { loadChecker } from "../core/checkers/load-checker.js";
import { OVERRIDE_SPECIFICITY } from "../core/config/compose-overrides.js";
import {
  checkerLoadError,
  checkerNameMismatchError,
  invalidParamCliError,
  isChekrError,
  overrideCollisionError,
  unknownReferenceError,
} from "../errors/index.js";

function hasOwn(value, key) {
  return Object.hasOwn(value, key);
}

export function orderedCheckerNames(config) {
  return Object.keys(config.checkers);
}

export async function loadCheckerEntry(config, name, cwd) {
  if (!hasOwn(config.checkers, name)) {
    throw unknownReferenceError("checker", name, "config.checkers");
  }

  const registration = config.checkers[name];
  try {
    const loaded = await loadChecker(registration.module, cwd);
    if (loaded.definition.name !== name) {
      throw checkerNameMismatchError(name, loaded.definition.name, registration.module);
    }
    return { name, registration, ...loaded };
  } catch (error) {
    if (isChekrError(error)) throw error;
    throw checkerLoadError(name, registration.module, error);
  }
}

export async function loadAllCheckerEntries(config, cwd) {
  const entries = [];
  for (const name of orderedCheckerNames(config)) {
    entries.push(await loadCheckerEntry(config, name, cwd));
  }
  return entries;
}

export async function inspectCheckerEntries(config, cwd) {
  const checkers = [];
  const errors = [];

  for (const name of orderedCheckerNames(config)) {
    try {
      checkers.push(await loadCheckerEntry(config, name, cwd));
    } catch (error) {
      if (!isChekrError(error)) throw error;
      errors.push({
        code: error.code,
        origin: error.origin,
        severity: error.severity,
        category: error.category,
        message: error.externalMessage,
        ...(error.fixMessage ? { fixMessage: error.fixMessage } : {}),
        ...(error.context ? { context: error.context } : {}),
      });
    }
  }

  return { checkers, errors };
}

function findNodeParameterDefinition(tree, checkerRef, parameterName) {
  if (tree.name === checkerRef) {
    const own = tree.definition.parameters?.[parameterName];
    if (own) return own;
    for (const child of tree.children) {
      const childDef = child.definition.parameters?.[parameterName];
      if (childDef) return childDef;
    }
    return undefined;
  }

  for (const child of tree.children) {
    if (child.name === checkerRef) {
      return child.definition.parameters?.[parameterName];
    }
  }
  return undefined;
}

export async function parseParamOverrides(assignments, config, cwd) {
  const paramsByChecker = new Map();
  const loadedByRoot = new Map();

  for (let idx = 0; idx < assignments.length; idx += 1) {
    const assignment = assignments[idx];
    const equalsIndex = assignment.indexOf("=");
    const dotIndex = assignment.indexOf(".");
    if (equalsIndex <= 0 || dotIndex <= 0 || dotIndex > equalsIndex - 1) {
      throw invalidParamCliError(
        `Invalid --param value "${assignment}"; expected checker.name=value`,
      );
    }

    const checkerRef = assignment.slice(0, dotIndex);
    const parameterName = assignment.slice(dotIndex + 1, equalsIndex);
    const rawValue = assignment.slice(equalsIndex + 1);
    if (checkerRef.trim() === "" || parameterName.trim() === "") {
      throw invalidParamCliError(
        `Invalid --param value "${assignment}"; expected checker.name=value`,
      );
    }

    const slashIndex = checkerRef.indexOf("/");
    const rootName = slashIndex > 0 ? checkerRef.slice(0, slashIndex) : checkerRef;

    let loaded = loadedByRoot.get(rootName);
    if (!loaded) {
      loaded = await loadCheckerEntry(config, rootName, cwd);
      loadedByRoot.set(rootName, loaded);
    }

    if (slashIndex > 0) {
      const childExists = loaded.tree.children.some((child) => child.name === checkerRef);
      if (!childExists) {
        throw unknownReferenceError("checker", checkerRef, "--param");
      }
    }

    const definition = findNodeParameterDefinition(loaded.tree, checkerRef, parameterName);
    if (!definition) {
      throw invalidParamCliError(
        `Unknown parameter "${parameterName}" for checker "${checkerRef}"`,
        { checker: checkerRef },
      );
    }

    let value;
    try {
      value = coerceParameterValue(definition, rawValue);
    } catch (error) {
      throw invalidParamCliError(
        `Invalid value for --param ${checkerRef}.${parameterName}`,
        { checker: checkerRef, cause: error },
      );
    }

    let checkerParams = paramsByChecker.get(checkerRef);
    if (!checkerParams) {
      checkerParams = new Map();
      paramsByChecker.set(checkerRef, checkerParams);
    }
    if (checkerParams.has(parameterName)) {
      throw overrideCollisionError(
        `checker:${checkerRef}.params`,
        parameterName,
        OVERRIDE_SPECIFICITY.CLI,
        `cli:--param#${checkerParams.get(parameterName).index + 1}`,
        `cli:--param#${idx + 1}`,
      );
    }
    checkerParams.set(parameterName, { value, index: idx });
  }

  return Object.fromEntries(
    [...paramsByChecker].map(([checkerName, parameters]) => [
      checkerName,
      Object.fromEntries([...parameters].map(([key, entry]) => [key, entry.value])),
    ]),
  );
}
