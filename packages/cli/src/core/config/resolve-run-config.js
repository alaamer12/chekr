import os from "node:os";
import { resolve } from "node:path";
import {
  assertConcurrency,
  assertIsolation,
  defineConfig,
} from "../../contracts/define-config.js";
import { isPlainObject, resolveCheckerParams } from "../../contracts/parameters.js";
import {
  checkerNameMismatchError,
  configSchemaError,
  isChekrError,
  parameterValidationError,
  staleOverrideWarning,
  unknownReferenceError,
} from "../../errors/index.js";
import { loadChecker } from "../checkers/load-checker.js";
import {
  composeLayeredOverrides,
  deepFreeze,
  OVERRIDE_SCOPES,
  OVERRIDE_SPECIFICITY,
  scopeParentLayerToChild,
} from "./compose-overrides.js";

const TARGET_MODES = new Set(["full", "changed", "staged"]);
const GROUPING_MODES = new Set(["rule", "fixStrategy", "checker", "severity"]);
const OUTPUT_FORMATS = new Set(["agent", "terminal"]);

const EXECUTION_SETTING_KEYS = new Set([
  "failFast",
  "grouping",
  "format",
  "concurrency",
  "isolation",
]);

function hasOwn(value, key) {
  return Object.hasOwn(value, key);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function assertNonEmptyString(value, path) {
  if (typeof value !== "string" || value.trim() === "") {
    throw configSchemaError(`${path} must be a non-empty string`, { field: path });
  }
}

function assertRecord(value, path) {
  if (!isPlainObject(value)) {
    throw configSchemaError(`${path} must be a plain object`, { field: path });
  }
}

export function resolveConcurrency(value) {
  if (value === undefined || value === "auto") {
    const detected =
      typeof os.availableParallelism === "function"
        ? os.availableParallelism()
        : os.cpus().length;
    return Math.max(1, detected || 1);
  }
  assertConcurrency(value, "concurrency");
  return value;
}

function isKnownCheckerRef(name, knownRoots) {
  if (knownRoots.has(name)) return true;
  const slash = name.indexOf("/");
  if (slash <= 0 || slash === name.length - 1) return false;
  return knownRoots.has(name.slice(0, slash));
}

function validateCheckerSelection(checkers, path, knownRoots) {
  if (!Array.isArray(checkers)) {
    throw configSchemaError(`${path} must be an array of checker names`, { field: path });
  }

  const selected = new Set();
  for (const name of checkers) {
    assertNonEmptyString(name, `${path} entry`);
    if (!isKnownCheckerRef(name, knownRoots)) {
      throw unknownReferenceError("checker", name, path);
    }
    if (selected.has(name)) {
      throw configSchemaError(`Duplicate checker "${name}" at ${path}`, { field: path });
    }
    selected.add(name);
  }
}

function validateTargetSelections(targets, path, knownTargets) {
  assertRecord(targets, path);
  for (const [name, mode] of Object.entries(targets)) {
    assertNonEmptyString(name, `${path} entry`);
    if (!knownTargets.has(name)) throw unknownReferenceError("target", name, path);
    if (!TARGET_MODES.has(mode)) {
      throw configSchemaError(`${path}.${name} must be one of: ${[...TARGET_MODES].join(", ")}`, {
        field: `${path}.${name}`,
      });
    }
  }
}

function validateParamSelections(params, path, knownRoots) {
  assertRecord(params, path);
  for (const [checkerName, checkerParams] of Object.entries(params)) {
    assertNonEmptyString(checkerName, `${path} checker name`);
    if (!isKnownCheckerRef(checkerName, knownRoots)) {
      throw unknownReferenceError("checker", checkerName, path);
    }
    assertRecord(checkerParams, `${path}.${checkerName}`);
  }
}

function validateGrouping(grouping, path) {
  if (grouping === "auto" || grouping === "none") return;
  assertRecord(grouping, path);
  for (const key of Object.keys(grouping)) {
    if (key !== "by") {
      throw configSchemaError(`Unknown field "${key}" at ${path}`, { field: `${path}.${key}` });
    }
  }
  if (!GROUPING_MODES.has(grouping.by)) {
    throw configSchemaError(`${path}.by must be one of: ${[...GROUPING_MODES].join(", ")}`, {
      field: `${path}.by`,
    });
  }
}

function applyTargetSelections(targets, selections) {
  if (!selections) return;
  for (const [name, mode] of Object.entries(selections)) targets.set(name, mode);
}

function paramsForChecker(params, checkerName) {
  return params && hasOwn(params, checkerName) ? params[checkerName] : undefined;
}

function collectAllowedFamilyParams(treeNode) {
  const keys = new Set(Object.keys(treeNode.definition.parameters ?? {}));
  for (const child of treeNode.children) {
    for (const key of collectAllowedFamilyParams(child)) keys.add(key);
  }
  return keys;
}

function validateParentParamLayers(rootName, treeNode, layers) {
  const allowedKeys = collectAllowedFamilyParams(treeNode);
  for (const { name: layerName, fields } of layers) {
    if (!fields) continue;
    for (const key of Object.keys(fields)) {
      if (!allowedKeys.has(key)) {
        throw parameterValidationError(
          rootName,
          `Unknown parameter "${key}" in override layer "${layerName}"`,
        );
      }
    }
  }
}

function isNodeSelected(nodeName, rootName, requestedSet) {
  if (!requestedSet) return true;
  if (requestedSet.has(nodeName)) return true;
  if (requestedSet.has(rootName)) return true;
  for (const req of requestedSet) {
    if (nodeName.startsWith(`${req}/`)) return true;
  }
  return false;
}

function pickDefined(obj, keys) {
  if (!obj) return undefined;
  const picked = {};
  for (const key of keys) {
    if (obj[key] !== undefined) picked[key] = obj[key];
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

export async function resolveRunConfig(config, options = {}) {
  defineConfig(config);
  assertRecord(options, "Run options");

  const cwd = resolve(options.cwd ?? process.cwd());
  const knownRoots = new Set(Object.keys(config.checkers));
  const knownTargets = new Set(Object.keys(config.targets));
  const invocationName = options.invocation;

  if (invocationName !== undefined) {
    assertNonEmptyString(invocationName, "options.invocation");
    if (!config.invocations || !hasOwn(config.invocations, invocationName)) {
      throw unknownReferenceError("invocation", invocationName, "options.invocation");
    }
  }

  const invocation = invocationName === undefined ? undefined : config.invocations[invocationName];
  const profile =
    invocation?.profile === undefined ? undefined : config.profiles[invocation.profile];

  if (options.checkers !== undefined) {
    validateCheckerSelection(options.checkers, "options.checkers", knownRoots);
  }
  if (options.targets !== undefined) {
    validateTargetSelections(options.targets, "options.targets", knownTargets);
  }
  if (options.params !== undefined) {
    validateParamSelections(options.params, "options.params", knownRoots);
  }
  if (options.failFast !== undefined && typeof options.failFast !== "boolean") {
    throw configSchemaError("options.failFast must be a boolean", { field: "options.failFast" });
  }
  if (options.grouping !== undefined) validateGrouping(options.grouping, "options.grouping");
  if (options.format !== undefined && !OUTPUT_FORMATS.has(options.format)) {
    throw configSchemaError(`options.format must be one of: ${[...OUTPUT_FORMATS].join(", ")}`, {
      field: "options.format",
    });
  }
  if (options.concurrency !== undefined) {
    assertConcurrency(options.concurrency, "options.concurrency");
  }
  if (options.isolation !== undefined) {
    assertIsolation(options.isolation, "options.isolation");
  }

  const executionComposed = composeLayeredOverrides({
    scope: OVERRIDE_SCOPES.GLOBAL,
    allowedKeys: EXECUTION_SETTING_KEYS,
    base: {
      failFast: false,
      grouping: "auto",
      format: "agent",
      concurrency: "auto",
      isolation: "worker",
    },
    contributions: [
      {
        layer: "config",
        specificity: OVERRIDE_SPECIFICITY.ROOT_CONFIG,
        fields: pickDefined(config, ["concurrency", "isolation"]),
      },
      ...(profile
        ? [
            {
              layer: `profile:${invocation.profile}`,
              specificity: OVERRIDE_SPECIFICITY.PROFILE,
              fields: pickDefined(profile, [
                "failFast",
                "grouping",
                "format",
                "concurrency",
                "isolation",
              ]),
            },
          ]
        : []),
      ...(invocation
        ? [
            {
              layer: `invocation:${invocationName}`,
              specificity: OVERRIDE_SPECIFICITY.INVOCATION,
              fields: pickDefined(invocation, ["concurrency", "isolation"]),
            },
          ]
        : []),
      {
        layer: "cli",
        specificity: OVERRIDE_SPECIFICITY.CLI,
        fields: pickDefined(options, [
          "failFast",
          "grouping",
          "format",
          "concurrency",
          "isolation",
        ]),
      },
    ],
  });

  const overrideWarnings = [...executionComposed.warnings];
  const defaultIsolation = executionComposed.values.isolation;
  const concurrency = resolveConcurrency(executionComposed.values.concurrency);

  const requestedCheckers = options.checkers ?? invocation?.checkers;
  const requestedSet = requestedCheckers ? new Set(requestedCheckers) : undefined;

  const candidateRegistrations = Object.entries(config.checkers).filter(([rootName]) => {
    if (!requestedSet) return true;
    if (requestedSet.has(rootName)) return true;
    for (const req of requestedSet) {
      if (req.startsWith(`${rootName}/`)) return true;
    }
    return false;
  });

  const loadedRoots = await Promise.all(
    candidateRegistrations.map(async ([name, registration]) => {
      const loaded = await loadChecker(registration.module, cwd);
      if (loaded.definition.name !== name) {
        throw checkerNameMismatchError(name, loaded.definition.name, registration.module);
      }

      if (registration.children) {
        const knownChildren = new Set(loaded.tree.children.map((child) => child.localName));
        for (const childKey of Object.keys(registration.children)) {
          if (!knownChildren.has(childKey)) {
            throw unknownReferenceError("child checker", childKey, `checkers.${name}.children`);
          }
        }
      }

      return { name, registration, loaded };
    }),
  );

  const allKnownQualified = new Set();
  for (const { name, loaded } of loadedRoots) {
    allKnownQualified.add(name);
    const walkNames = (node) => {
      allKnownQualified.add(node.name);
      for (const child of node.children) walkNames(child);
    };
    walkNames(loaded.tree);
  }
  if (requestedSet) {
    for (const ref of requestedSet) {
      if (!allKnownQualified.has(ref)) {
        throw unknownReferenceError("checker", ref, "checker selection");
      }
    }
  }
  for (const [sourceLabel, paramSource] of [
    ["profile.params", profile?.params],
    ["invocation.params", invocation?.params],
    ["options.params", options.params],
  ]) {
    if (!paramSource) continue;
    for (const ref of Object.keys(paramSource)) {
      if (ref.includes("/") && !allKnownQualified.has(ref)) {
        throw unknownReferenceError("checker", ref, sourceLabel);
      }
    }
  }

  const targets = new Map();
  const resolvedCheckers = [];
  const executionUnits = [];
  const familyTrees = [];
  const overrideProvenance = { global: executionComposed.provenance };

  for (const { name: rootName, registration, loaded } of loadedRoots) {
    const rootTree = loaded.tree;

    const rootIsoComposed = composeLayeredOverrides({
      scope: `${OVERRIDE_SCOPES.CHECKER}:${rootName}`,
      allowedKeys: new Set(["isolation"]),
      base: { isolation: defaultIsolation },
      contributions: [
        ...(loaded.definition.isolation !== undefined
          ? [
              {
                layer: `checker:${rootName}`,
                specificity: OVERRIDE_SPECIFICITY.ROOT_CONFIG,
                fields: { isolation: loaded.definition.isolation },
              },
            ]
          : []),
        ...(registration.isolation !== undefined
          ? [
              {
                layer: `registration:${rootName}`,
                specificity: OVERRIDE_SPECIFICITY.CHILD_REGISTRATION,
                fields: { isolation: registration.isolation },
              },
            ]
          : []),
        ...(options.isolation !== undefined
          ? [
              {
                layer: "cli",
                specificity: OVERRIDE_SPECIFICITY.CLI,
                fields: { isolation: options.isolation },
              },
            ]
          : []),
      ],
    });
    const rootIsolation = rootIsoComposed.values.isolation;

    const parentLayers = [
      { name: `registration:${rootName}`, fields: registration.params },
      { name: `profile:${invocation?.profile ?? ""}`, fields: paramsForChecker(profile?.params, rootName) },
      { name: `invocation:${invocationName ?? ""}`, fields: paramsForChecker(invocation?.params, rootName) },
      { name: "cli", fields: paramsForChecker(options.params, rootName) },
    ];
    validateParentParamLayers(rootName, rootTree, parentLayers);

    const rootParamDefs = loaded.definition.parameters ?? {};
    const rootAllowedParamKeys = new Set(Object.keys(rootParamDefs));
    const rootParamComposed = composeLayeredOverrides({
      scope: `${OVERRIDE_SCOPES.CHECKER}:${rootName}.params`,
      allowedKeys: rootAllowedParamKeys,
      base: {},
      contributions: [
        {
          layer: `registration:${rootName}`,
          specificity: OVERRIDE_SPECIFICITY.ROOT_CONFIG,
          fields: scopeParentLayerToChild(registration.params, rootParamDefs),
        },
        ...(profile
          ? [
              {
                layer: `profile:${invocation.profile}`,
                specificity: OVERRIDE_SPECIFICITY.PROFILE,
                fields: scopeParentLayerToChild(
                  paramsForChecker(profile.params, rootName),
                  rootParamDefs,
                ),
              },
            ]
          : []),
        ...(invocation
          ? [
              {
                layer: `invocation:${invocationName}`,
                specificity: OVERRIDE_SPECIFICITY.INVOCATION,
                fields: scopeParentLayerToChild(
                  paramsForChecker(invocation.params, rootName),
                  rootParamDefs,
                ),
              },
            ]
          : []),
        {
          layer: "cli",
          specificity: OVERRIDE_SPECIFICITY.CLI,
          fields: scopeParentLayerToChild(paramsForChecker(options.params, rootName), rootParamDefs),
        },
      ],
    });
    overrideWarnings.push(...rootParamComposed.warnings);
    overrideProvenance[rootName] = rootParamComposed.provenance;

    let rootParams;
    try {
      rootParams = deepFreeze(resolveCheckerParams(rootParamDefs, { ...rootParamComposed.values }));
    } catch (error) {
      if (isChekrError(error)) throw error;
      throw parameterValidationError(rootName, errorMessage(error), { cause: error });
    }

    const resolveChildEntry = (childNode, childPath) => {
      const childReg = registration.children?.[childNode.localName];
      if (childReg?.enabled === false) {
        for (const [layerLabel, paramMap] of [
          [`profile:${invocation?.profile ?? ""}`, profile?.params],
          [`invocation:${invocationName ?? ""}`, invocation?.params],
          ["cli", options.params],
        ]) {
          if (paramsForChecker(paramMap, childNode.name)) {
            overrideWarnings.push(staleOverrideWarning(rootName, childNode.name, layerLabel));
          }
        }
        return null;
      }
      if (!isNodeSelected(childNode.name, rootName, requestedSet)) return null;

      const childTarget = childReg?.target ?? registration.target;
      const childIsoComposed = composeLayeredOverrides({
        scope: `${OVERRIDE_SCOPES.CHILD}:${childNode.name}`,
        allowedKeys: new Set(["isolation"]),
        base: { isolation: rootIsolation },
        contributions: [
          ...(childNode.definition.isolation !== undefined
            ? [
                {
                  layer: `checker:${childNode.name}`,
                  specificity: OVERRIDE_SPECIFICITY.ROOT_CONFIG,
                  fields: { isolation: childNode.definition.isolation },
                },
              ]
            : []),
          ...(childReg?.isolation !== undefined
            ? [
                {
                  layer: `registration:${childNode.name}`,
                  specificity: OVERRIDE_SPECIFICITY.CHILD_REGISTRATION,
                  fields: { isolation: childReg.isolation },
                },
              ]
            : []),
          ...(options.isolation !== undefined
            ? [
                {
                  layer: "cli",
                  specificity: OVERRIDE_SPECIFICITY.CLI,
                  fields: { isolation: options.isolation },
                },
              ]
            : []),
        ],
      });
      const childIsolation = childIsoComposed.values.isolation;

      const childParamDefs = childNode.definition.parameters ?? {};
      const childAllowedKeys = new Set(Object.keys(childParamDefs));

      const childParamComposed = composeLayeredOverrides({
        scope: `${OVERRIDE_SCOPES.CHILD}:${childNode.name}.params`,
        allowedKeys: childAllowedKeys,
        base: {},
        contributions: [
          {
            layer: `registration:${rootName} (inherited)`,
            specificity: OVERRIDE_SPECIFICITY.ROOT_CONFIG,
            fields: scopeParentLayerToChild(registration.params, childParamDefs),
          },
          {
            layer: `registration:${childNode.name}`,
            specificity: OVERRIDE_SPECIFICITY.CHILD_REGISTRATION,
            fields: childReg?.params,
          },
          ...(profile
            ? [
                {
                  layer: `profile:${invocation.profile} (inherited)`,
                  specificity: OVERRIDE_SPECIFICITY.PROFILE,
                  fields: scopeParentLayerToChild(
                    paramsForChecker(profile.params, rootName),
                    childParamDefs,
                  ),
                },
                {
                  layer: `profile:${invocation.profile}:${childNode.name}`,
                  specificity: OVERRIDE_SPECIFICITY.PROFILE + 0.5,
                  fields: paramsForChecker(profile.params, childNode.name),
                },
              ]
            : []),
          ...(invocation
            ? [
                {
                  layer: `invocation:${invocationName} (inherited)`,
                  specificity: OVERRIDE_SPECIFICITY.INVOCATION,
                  fields: scopeParentLayerToChild(
                    paramsForChecker(invocation.params, rootName),
                    childParamDefs,
                  ),
                },
                {
                  layer: `invocation:${invocationName}:${childNode.name}`,
                  specificity: OVERRIDE_SPECIFICITY.INVOCATION + 0.5,
                  fields: paramsForChecker(invocation.params, childNode.name),
                },
              ]
            : []),
          {
            layer: `cli:${rootName} (inherited)`,
            specificity: OVERRIDE_SPECIFICITY.CLI,
            fields: scopeParentLayerToChild(
              paramsForChecker(options.params, rootName),
              childParamDefs,
            ),
          },
          {
            layer: `cli:${childNode.name}`,
            specificity: OVERRIDE_SPECIFICITY.CLI + 0.5,
            fields: paramsForChecker(options.params, childNode.name),
          },
        ],
      });
      overrideWarnings.push(...childParamComposed.warnings);
      overrideProvenance[childNode.name] = childParamComposed.provenance;

      let childParams;
      try {
        childParams = deepFreeze(
          resolveCheckerParams(childParamDefs, { ...childParamComposed.values }),
        );
      } catch (error) {
        if (isChekrError(error)) throw error;
        throw parameterValidationError(childNode.name, errorMessage(error), { cause: error });
      }

      if (!targets.has(childTarget)) {
        targets.set(childTarget, config.targets[childTarget].mode ?? "full");
      }

      const entry = {
        name: childNode.name,
        localName: childNode.localName,
        parent: rootName,
        familyType: rootTree.familyType,
        module: registration.module,
        language: loaded.language,
        target: childTarget,
        isolation: childIsolation,
        params: childParams,
        doc: childNode.doc,
        description: childNode.description,
        childPath,
        definition: childNode.definition,
        sourceHash: loaded.sourceHash,
      };
      resolvedCheckers.push(entry);
      return entry;
    };

    if (rootTree.children.length === 0) {
      if (!isNodeSelected(rootName, rootName, requestedSet)) continue;
      if (!targets.has(registration.target)) {
        targets.set(registration.target, config.targets[registration.target].mode ?? "full");
      }

      const entry = {
        name: rootName,
        localName: rootName,
        parent: undefined,
        familyType: undefined,
        module: registration.module,
        language: loaded.language,
        target: registration.target,
        isolation: rootIsolation,
        params: rootParams,
        doc: loaded.doc,
        description: loaded.definition.description,
        childPath: [],
        definition: loaded.definition,
        sourceHash: loaded.sourceHash,
      };
      resolvedCheckers.push(entry);
      executionUnits.push({
        kind: "single",
        name: rootName,
        rootName,
        parent: undefined,
        familyType: undefined,
        module: registration.module,
        language: loaded.language,
        target: registration.target,
        isolation: rootIsolation,
        params: rootParams,
        doc: loaded.doc,
        description: loaded.definition.description,
        childPath: [],
        sourceHash: loaded.sourceHash,
      });
      familyTrees.push({
        name: rootName,
        doc: loaded.doc,
        description: loaded.definition.description,
        language: loaded.language,
        familyType: undefined,
        children: [],
      });
      continue;
    }

    const enabledChildren = [];
    for (const childNode of rootTree.children) {
      const resolvedChild = resolveChildEntry(childNode, [childNode.localName]);
      if (resolvedChild) enabledChildren.push(resolvedChild);
    }

    const parentDirectlyRunnable =
      typeof loaded.definition.run === "function" &&
      isNodeSelected(rootName, rootName, requestedSet);

    if (!parentDirectlyRunnable && enabledChildren.length === 0) continue;

    if (!targets.has(registration.target)) {
      targets.set(registration.target, config.targets[registration.target].mode ?? "full");
    }

    const familyType = rootTree.familyType ?? "group";
    familyTrees.push({
      name: rootName,
      doc: loaded.doc,
      description: loaded.definition.description,
      language: loaded.language,
      familyType,
      children: enabledChildren.map((child) => ({
        name: child.name,
        localName: child.localName,
        doc: child.doc,
        description: child.description,
      })),
    });

    if (familyType === "relationship") {
      if (parentDirectlyRunnable) {
        resolvedCheckers.push({
          name: rootName,
          localName: rootName,
          parent: undefined,
          familyType,
          module: registration.module,
          language: loaded.language,
          target: registration.target,
          isolation: rootIsolation,
          params: rootParams,
          doc: loaded.doc,
          description: loaded.definition.description,
          childPath: [],
          definition: loaded.definition,
          sourceHash: loaded.sourceHash,
        });
      }
      executionUnits.push({
        kind: "relationship",
        name: rootName,
        rootName,
        familyType: "relationship",
        module: registration.module,
        language: loaded.language,
        target: registration.target,
        isolation: rootIsolation,
        parentParams: rootParams,
        runParent: parentDirectlyRunnable,
        doc: loaded.doc,
        description: loaded.definition.description,
        sourceHash: loaded.sourceHash,
        children: enabledChildren.map((child) => ({
          name: child.name,
          localName: child.localName,
          parent: rootName,
          familyType: "relationship",
          module: child.module,
          language: child.language,
          target: child.target,
          isolation: child.isolation,
          params: child.params,
          doc: child.doc,
          description: child.description,
          childPath: child.childPath,
          sourceHash: child.sourceHash,
        })),
      });
    } else {
      if (parentDirectlyRunnable) {
        const parentUnit = {
          name: rootName,
          localName: rootName,
          parent: undefined,
          familyType: "group",
          module: registration.module,
          language: loaded.language,
          target: registration.target,
          isolation: rootIsolation,
          params: rootParams,
          doc: loaded.doc,
          description: loaded.definition.description,
          childPath: [],
          definition: loaded.definition,
          sourceHash: loaded.sourceHash,
        };
        resolvedCheckers.push(parentUnit);
        executionUnits.push({
          kind: "single",
          name: parentUnit.name,
          rootName,
          parent: undefined,
          familyType: "group",
          module: parentUnit.module,
          language: parentUnit.language,
          target: parentUnit.target,
          isolation: parentUnit.isolation,
          params: parentUnit.params,
          doc: parentUnit.doc,
          description: parentUnit.description,
          childPath: [],
          sourceHash: parentUnit.sourceHash,
        });
      }
      for (const child of enabledChildren) {
        executionUnits.push({
          kind: "single",
          name: child.name,
          rootName,
          parent: rootName,
          familyType: "group",
          module: child.module,
          language: child.language,
          target: child.target,
          isolation: child.isolation,
          params: child.params,
          doc: child.doc,
          description: child.description,
          childPath: child.childPath,
          sourceHash: child.sourceHash,
        });
      }
    }
  }

  if (executionUnits.length > 0) {
    applyTargetSelections(targets, invocation?.targets);
    applyTargetSelections(targets, options.targets);
  }

  return {
    checkers: resolvedCheckers,
    executionUnits,
    familyTrees,
    targets: Object.fromEntries(targets),
    params: Object.fromEntries(resolvedCheckers.map((checker) => [checker.name, checker.params])),
    failFast: executionComposed.values.failFast,
    grouping: executionComposed.values.grouping,
    format: executionComposed.values.format,
    concurrency,
    isolation: defaultIsolation,
    invocation: invocationName,
    warnings: overrideWarnings,
    provenance: deepFreeze(overrideProvenance),
  };
}
