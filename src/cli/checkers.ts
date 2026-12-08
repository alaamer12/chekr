import { coerceParameterValue } from "../contracts/parameters.ts";
import { loadChecker } from "../core/checkers/load-checker.ts";
import { OVERRIDE_SPECIFICITY } from "../core/config/compose-overrides.ts";
import {
  checkerLoadError,
  checkerNameMismatchError,
  invalidParamCliError,
  isChekrError,
  overrideCollisionError,
  serializeError,
  unknownReferenceError,
} from "../errors/index.ts";
import {
  type CheckerRegistration,
  type CheckerTreeNode,
  type ChekrConfig,
  type LoadedChecker,
  type ParameterDefinition,
  type ParameterValue,
  type RawParameterBag,
  type SerializedError,
  toAbsolutePath,
} from "../types/index.ts";

function hasOwn(value: object, key: string): boolean {
  return Object.hasOwn(value, key);
}

export interface LoadedCheckerEntry extends LoadedChecker {
  readonly name: string;
  readonly registration: CheckerRegistration;
}

export function orderedCheckerNames(config: ChekrConfig): readonly string[] {
  return Object.keys(config.checkers);
}

export async function loadCheckerEntry(
  config: ChekrConfig,
  name: string,
  cwd: string,
): Promise<LoadedCheckerEntry> {
  if (!hasOwn(config.checkers, name)) {
    throw unknownReferenceError("checker", name, "config.checkers");
  }

  const registration = config.checkers[name]!;
  try {
    const loaded = await loadChecker(registration.module, toAbsolutePath(cwd));
    if (loaded.definition.name !== name) {
      throw checkerNameMismatchError(name, loaded.definition.name, registration.module);
    }
    return { name, registration, ...loaded };
  } catch (error) {
    if (isChekrError(error)) throw error;
    throw checkerLoadError(name, registration.module, error);
  }
}

export async function loadAllCheckerEntries(
  config: ChekrConfig,
  cwd: string,
): Promise<readonly LoadedCheckerEntry[]> {
  const entries: LoadedCheckerEntry[] = [];
  for (const name of orderedCheckerNames(config)) {
    entries.push(await loadCheckerEntry(config, name, cwd));
  }
  return entries;
}

export async function inspectCheckerEntries(
  config: ChekrConfig,
  cwd: string,
  options: { readonly debug?: boolean } = {},
): Promise<{
  readonly checkers: readonly LoadedCheckerEntry[];
  readonly errors: readonly SerializedError[];
}> {
  const checkers: LoadedCheckerEntry[] = [];
  const errors: SerializedError[] = [];

  for (const name of orderedCheckerNames(config)) {
    try {
      checkers.push(await loadCheckerEntry(config, name, cwd));
    } catch (error) {
      if (!isChekrError(error)) throw error;
      errors.push(serializeError(error, { includeInternal: options.debug === true }));
    }
  }

  return { checkers, errors };
}

function findNodeParameterDefinition(
  tree: CheckerTreeNode,
  checkerRef: string,
  parameterName: string,
): ParameterDefinition | undefined {
  if (tree.name === checkerRef) {
    const own = tree.definition.parameters?.[parameterName];
    if (own !== undefined) return own;
    for (const child of tree.children) {
      const childDef = child.definition.parameters?.[parameterName];
      if (childDef !== undefined) return childDef;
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

export async function parseParamOverrides(
  assignments: readonly string[],
  config: ChekrConfig,
  cwd: string,
): Promise<Readonly<Record<string, RawParameterBag>>> {
  const paramsByChecker = new Map<
    string,
    Map<string, { readonly value: ParameterValue; readonly index: number }>
  >();
  const loadedByRoot = new Map<string, LoadedCheckerEntry>();

  for (let idx = 0; idx < assignments.length; idx += 1) {
    const assignment = assignments[idx]!;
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
    if (loaded === undefined) {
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
    if (definition === undefined) {
      throw invalidParamCliError(
        `Unknown parameter "${parameterName}" for checker "${checkerRef}"`,
        { checker: checkerRef },
      );
    }

    let value: ParameterValue;
    try {
      value = coerceParameterValue(definition, rawValue);
    } catch (error) {
      throw invalidParamCliError(`Invalid value for --param ${checkerRef}.${parameterName}`, {
        checker: checkerRef,
        cause: error,
      });
    }

    let checkerParams = paramsByChecker.get(checkerRef);
    if (checkerParams === undefined) {
      checkerParams = new Map();
      paramsByChecker.set(checkerRef, checkerParams);
    }
    const existing = checkerParams.get(parameterName);
    if (existing !== undefined) {
      throw overrideCollisionError(
        `checker:${checkerRef}.params`,
        parameterName,
        OVERRIDE_SPECIFICITY.CLI,
        `cli:--param#${existing.index + 1}`,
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
