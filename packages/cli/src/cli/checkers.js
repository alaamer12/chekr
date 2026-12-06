import { coerceParameterValue } from "../contracts/parameters.js";
import { loadChecker } from "../core/checkers/load-checker.js";
import { CliError, errorMessage, UsageError } from "./errors.js";

function hasOwn(value, key) {
  return Object.hasOwn(value, key);
}

export function sortedCheckerNames(config) {
  return Object.keys(config.checkers).sort();
}

export async function loadCheckerEntry(config, name, cwd) {
  if (!hasOwn(config.checkers, name)) {
    throw new CliError(`Unknown checker "${name}"`, { code: "config", checker: name });
  }

  const registration = config.checkers[name];
  try {
    const loaded = await loadChecker(registration.module, cwd);
    if (loaded.definition.name !== name) {
      throw new CliError(
        `Checker registration "${name}" loaded module name "${loaded.definition.name}"`,
        { code: "checker-name", checker: name, file: registration.module },
      );
    }
    return { name, registration, ...loaded };
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(
      `Failed to load checker "${name}" at ${registration.module}: ${errorMessage(error)}`,
      { code: "checker-load", checker: name, file: registration.module, cause: error },
    );
  }
}

export async function loadAllCheckerEntries(config, cwd) {
  const entries = [];
  for (const name of sortedCheckerNames(config)) {
    entries.push(await loadCheckerEntry(config, name, cwd));
  }
  return entries;
}

export async function inspectCheckerEntries(config, cwd) {
  const checkers = [];
  const errors = [];

  for (const name of sortedCheckerNames(config)) {
    try {
      checkers.push(await loadCheckerEntry(config, name, cwd));
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      errors.push({
        code: error.code,
        message: error.message,
        checker: error.checker,
        file: error.file,
      });
    }
  }

  return { checkers, errors };
}

export async function parseParamOverrides(assignments, config, cwd) {
  const paramsByChecker = new Map();
  const loadedByName = new Map();

  for (const assignment of assignments) {
    const equalsIndex = assignment.indexOf("=");
    const dotIndex = assignment.indexOf(".");
    if (equalsIndex <= 0 || dotIndex <= 0 || dotIndex > equalsIndex - 1) {
      throw new UsageError(`Invalid --param value "${assignment}"; expected checker.name=value`);
    }

    const checkerName = assignment.slice(0, dotIndex);
    const parameterName = assignment.slice(dotIndex + 1, equalsIndex);
    const rawValue = assignment.slice(equalsIndex + 1);
    if (checkerName.trim() === "" || parameterName.trim() === "") {
      throw new UsageError(`Invalid --param value "${assignment}"; expected checker.name=value`);
    }

    let loaded = loadedByName.get(checkerName);
    if (!loaded) {
      loaded = await loadCheckerEntry(config, checkerName, cwd);
      loadedByName.set(checkerName, loaded);
    }

    const definitions = loaded.definition.parameters ?? {};
    if (!hasOwn(definitions, parameterName)) {
      throw new CliError(`Unknown parameter "${parameterName}" for checker "${checkerName}"`, {
        code: "param",
        checker: checkerName,
      });
    }

    let value;
    try {
      value = coerceParameterValue(definitions[parameterName], rawValue);
    } catch (error) {
      throw new CliError(
        `Invalid value for --param ${checkerName}.${parameterName}: ${errorMessage(error)}`,
        { code: "param", checker: checkerName, cause: error },
      );
    }

    let checkerParams = paramsByChecker.get(checkerName);
    if (!checkerParams) {
      checkerParams = new Map();
      paramsByChecker.set(checkerName, checkerParams);
    }
    checkerParams.set(parameterName, value);
  }

  return Object.fromEntries(
    [...paramsByChecker].map(([checkerName, parameters]) => [
      checkerName,
      Object.fromEntries(parameters),
    ]),
  );
}
