import os from "node:os";
import { resolve } from "node:path";
import {
  assertConcurrency,
  assertIsolation,
  validateConfigRuntime,
} from "../../contracts/define-config.ts";
import { isPlainObject, resolveCheckerParams } from "../../contracts/parameters.ts";
import {
  checkerNameMismatchError,
  configSchemaError,
  isChekrError,
  parameterValidationError,
  staleOverrideWarning,
  unknownReferenceError,
} from "../../errors/index.ts";
import {
  type CheckerName,
  type CheckerTreeNode,
  type ChekrConfig,
  type ChekrWarning,
  type ConcurrencySetting,
  EXPLICIT_GROUPING_MODES,
  type ExecutionUnit,
  type FamilyTreeMeta,
  type GroupingConfig,
  type IsolationMode,
  isExplicitGroupingMode,
  isNonEmptyString,
  isOutputFormat,
  isTargetMode,
  OUTPUT_FORMATS,
  type OutputFormat,
  type OverrideProvenanceMap,
  type RawParameterBag,
  type ResolvedCheckerEntry,
  type ResolvedParameterBag,
  type ResolvedRunConfig,
  type RunOptionsPatch,
  TARGET_MODES,
  type TargetMode,
  toAbsolutePath,
  toInvocationName,
  toModuleSpecifier,
  toRootCheckerName,
  toTargetName,
  toWorkerCount,
  type WorkerCount,
} from "../../types/index.ts";
import { type LoadCheckerOptions, loadChecker } from "../checkers/load-checker.ts";
import {
  composeLayeredOverrides,
  deepFreeze,
  OVERRIDE_SCOPES,
  OVERRIDE_SPECIFICITY,
  scopeParentLayerToChild,
} from "./compose-overrides.ts";

const EXECUTION_SETTING_KEYS: ReadonlySet<string> = new Set([
  "failFast",
  "grouping",
  "format",
  "concurrency",
  "isolation",
]);

function hasOwn(value: object, key: string): boolean {
  return Object.hasOwn(value, key);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertNonEmptyString(value: unknown, path: string): asserts value is string {
  if (!isNonEmptyString(value)) {
    throw configSchemaError(`${path} must be a non-empty string`, { field: path });
  }
}

function assertRecord(value: unknown, path: string): asserts value is Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw configSchemaError(`${path} must be a plain object`, { field: path });
  }
}

export function resolveConcurrency(value: ConcurrencySetting | undefined): WorkerCount {
  if (value === undefined || value === "auto") {
    const detected =
      typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
    return toWorkerCount(Math.max(1, detected || 1));
  }
  assertConcurrency(value, "concurrency");
  return value;
}

function isKnownCheckerRef(name: string, knownRoots: ReadonlySet<string>): boolean {
  if (knownRoots.has(name)) return true;
  const slash = name.indexOf("/");
  if (slash <= 0 || slash === name.length - 1) return false;
  return knownRoots.has(name.slice(0, slash));
}

function validateCheckerSelection(
  checkers: unknown,
  path: string,
  knownRoots: ReadonlySet<string>,
): void {
  if (!Array.isArray(checkers)) {
    throw configSchemaError(`${path} must be an array of checker names`, { field: path });
  }

  const selected = new Set<string>();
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

function validateTargetSelections(
  targets: unknown,
  path: string,
  knownTargets: ReadonlySet<string>,
): void {
  assertRecord(targets, path);
  for (const [name, mode] of Object.entries(targets)) {
    assertNonEmptyString(name, `${path} entry`);
    if (!knownTargets.has(name)) throw unknownReferenceError("target", name, path);
    if (!isTargetMode(mode)) {
      throw configSchemaError(`${path}.${name} must be one of: ${TARGET_MODES.join(", ")}`, {
        field: `${path}.${name}`,
      });
    }
  }
}

function validateParamSelections(
  params: unknown,
  path: string,
  knownRoots: ReadonlySet<string>,
): void {
  assertRecord(params, path);
  for (const [checkerName, checkerParams] of Object.entries(params)) {
    assertNonEmptyString(checkerName, `${path} checker name`);
    if (!isKnownCheckerRef(checkerName, knownRoots)) {
      throw unknownReferenceError("checker", checkerName, path);
    }
    assertRecord(checkerParams, `${path}.${checkerName}`);
  }
}

function validateGrouping(grouping: unknown, path: string): void {
  if (grouping === "auto" || grouping === "none") return;
  assertRecord(grouping, path);
  for (const key of Object.keys(grouping)) {
    if (key !== "by") {
      throw configSchemaError(`Unknown field "${key}" at ${path}`, { field: `${path}.${key}` });
    }
  }
  if (!isExplicitGroupingMode(grouping["by"])) {
    throw configSchemaError(`${path}.by must be one of: ${EXPLICIT_GROUPING_MODES.join(", ")}`, {
      field: `${path}.by`,
    });
  }
}

function applyTargetSelections(
  targets: Map<string, TargetMode>,
  selections: Readonly<Record<string, TargetMode>> | undefined,
): void {
  if (selections === undefined) return;
  for (const [name, mode] of Object.entries(selections)) targets.set(name, mode);
}

function paramsForChecker(
  params: Readonly<Record<string, RawParameterBag>> | undefined,
  checkerName: string,
): RawParameterBag | undefined {
  return params !== undefined && hasOwn(params, checkerName) ? params[checkerName] : undefined;
}

function collectAllowedFamilyParams(treeNode: CheckerTreeNode): Set<string> {
  const keys = new Set(Object.keys(treeNode.definition.parameters ?? {}));
  for (const child of treeNode.children) {
    for (const key of collectAllowedFamilyParams(child)) keys.add(key);
  }
  return keys;
}

function validateParentParamLayers(
  rootName: string,
  treeNode: CheckerTreeNode,
  layers: readonly { readonly name: string; readonly fields: RawParameterBag | undefined }[],
): void {
  const allowedKeys = collectAllowedFamilyParams(treeNode);
  for (const { name: layerName, fields } of layers) {
    if (fields === undefined) continue;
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

function isNodeSelected(
  nodeName: string,
  rootName: string,
  requestedSet: ReadonlySet<string> | undefined,
): boolean {
  if (requestedSet === undefined) return true;
  if (requestedSet.has(nodeName)) return true;
  if (requestedSet.has(rootName)) return true;
  for (const req of requestedSet) {
    if (nodeName.startsWith(`${req}/`)) return true;
  }
  return false;
}

function pickDefined(
  obj: object | undefined,
  keys: readonly string[],
): RawParameterBag | undefined {
  if (obj === undefined) return undefined;
  const record = obj as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    if (record[key] !== undefined) picked[key] = record[key];
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

interface GlobalExecutionSettings extends Record<string, unknown> {
  readonly failFast: boolean;
  readonly grouping: GroupingConfig;
  readonly format: OutputFormat;
  readonly concurrency: ConcurrencySetting;
  readonly isolation: IsolationMode;
}

export async function resolveRunConfig(
  config: ChekrConfig,
  options: RunOptionsPatch = {},
  loaderOptions: LoadCheckerOptions = {},
): Promise<ResolvedRunConfig> {
  validateConfigRuntime(config);
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw configSchemaError("Run options must be a plain object", { field: "options" });
  }

  const cwd = toAbsolutePath(resolve(options.cwd ?? process.cwd()));
  const knownRoots = new Set(Object.keys(config.checkers));
  const knownTargets = new Set(Object.keys(config.targets));
  const invocationName = options.invocation;

  if (invocationName !== undefined) {
    assertNonEmptyString(invocationName, "options.invocation");
    if (config.invocations === undefined || !hasOwn(config.invocations, invocationName)) {
      throw unknownReferenceError("invocation", invocationName, "options.invocation");
    }
  }

  const invocation =
    invocationName === undefined ? undefined : config.invocations?.[invocationName];
  const profile =
    invocation?.profile === undefined ? undefined : config.profiles?.[invocation.profile];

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
  if (options.format !== undefined && !isOutputFormat(options.format)) {
    throw configSchemaError(`options.format must be one of: ${OUTPUT_FORMATS.join(", ")}`, {
      field: "options.format",
    });
  }
  if (options.concurrency !== undefined) {
    assertConcurrency(options.concurrency, "options.concurrency");
  }
  if (options.isolation !== undefined) {
    assertIsolation(options.isolation, "options.isolation");
  }

  const executionComposed = composeLayeredOverrides<GlobalExecutionSettings>({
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
      ...(profile !== undefined && invocation?.profile !== undefined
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
      ...(invocation !== undefined && invocationName !== undefined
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

  const overrideWarnings: ChekrWarning[] = [...executionComposed.warnings];
  const defaultIsolation = executionComposed.values.isolation;
  const concurrency = resolveConcurrency(executionComposed.values.concurrency);

  const requestedCheckers = options.checkers ?? invocation?.checkers;
  const requestedSet =
    requestedCheckers !== undefined ? new Set<string>(requestedCheckers) : undefined;

  const candidateRegistrations = Object.entries(config.checkers).filter(([rootName]) => {
    if (requestedSet === undefined) return true;
    if (requestedSet.has(rootName)) return true;
    for (const req of requestedSet) {
      if (req.startsWith(`${rootName}/`)) return true;
    }
    return false;
  });

  const loadedRoots = await Promise.all(
    candidateRegistrations.map(async ([name, registration]) => {
      const loaded = await loadChecker(registration.module, cwd, loaderOptions);
      if (loaded.definition.name !== name) {
        throw checkerNameMismatchError(name, loaded.definition.name, registration.module);
      }

      if (registration.children !== undefined) {
        const knownChildren = new Set<string>(loaded.tree.children.map((child) => child.localName));
        for (const childKey of Object.keys(registration.children)) {
          if (!knownChildren.has(childKey)) {
            throw unknownReferenceError("child checker", childKey, `checkers.${name}.children`);
          }
        }
      }

      return { name: toRootCheckerName(name), registration, loaded };
    }),
  );

  const allKnownQualified = new Set<string>();
  for (const { name, loaded } of loadedRoots) {
    allKnownQualified.add(name);
    const walkNames = (node: CheckerTreeNode): void => {
      allKnownQualified.add(node.name);
      for (const child of node.children) walkNames(child);
    };
    walkNames(loaded.tree);
  }
  if (requestedSet !== undefined) {
    for (const ref of requestedSet) {
      if (!allKnownQualified.has(ref)) {
        throw unknownReferenceError("checker", ref, "checker selection");
      }
    }
  }
  const paramSources: readonly (readonly [
    string,
    Readonly<Record<string, RawParameterBag>> | undefined,
  ])[] = [
    ["profile.params", profile?.params],
    ["invocation.params", invocation?.params],
    ["options.params", options.params],
  ];
  for (const [sourceLabel, paramSource] of paramSources) {
    if (paramSource === undefined) continue;
    for (const ref of Object.keys(paramSource)) {
      if (ref.includes("/") && !allKnownQualified.has(ref)) {
        throw unknownReferenceError("checker", ref, sourceLabel);
      }
    }
  }

  const targets = new Map<string, TargetMode>();
  const resolvedCheckers: ResolvedCheckerEntry[] = [];
  const executionUnits: ExecutionUnit[] = [];
  const familyTrees: FamilyTreeMeta[] = [];
  const overrideProvenance: Record<string, OverrideProvenanceMap> = {
    global: executionComposed.provenance,
  };

  for (const { name: rootName, registration, loaded } of loadedRoots) {
    const rootTree = loaded.tree;
    const rootModule = toModuleSpecifier(registration.module);
    const rootTarget = toTargetName(registration.target);

    const rootIsoComposed = composeLayeredOverrides<{ readonly isolation: IsolationMode }>({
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
      {
        name: `profile:${invocation?.profile ?? ""}`,
        fields: paramsForChecker(profile?.params, rootName),
      },
      {
        name: `invocation:${invocationName ?? ""}`,
        fields: paramsForChecker(invocation?.params, rootName),
      },
      { name: "cli", fields: paramsForChecker(options.params, rootName) },
    ];
    validateParentParamLayers(rootName, rootTree, parentLayers);

    const rootParamDefs = loaded.definition.parameters ?? {};
    const rootAllowedParamKeys = new Set(Object.keys(rootParamDefs));
    const rootParamComposed = composeLayeredOverrides<Record<string, unknown>>({
      scope: `${OVERRIDE_SCOPES.CHECKER}:${rootName}.params`,
      allowedKeys: rootAllowedParamKeys,
      base: {},
      contributions: [
        {
          layer: `registration:${rootName}`,
          specificity: OVERRIDE_SPECIFICITY.ROOT_CONFIG,
          fields: scopeParentLayerToChild(registration.params, rootParamDefs),
        },
        ...(profile !== undefined && invocation?.profile !== undefined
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
        ...(invocation !== undefined && invocationName !== undefined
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
          fields: scopeParentLayerToChild(
            paramsForChecker(options.params, rootName),
            rootParamDefs,
          ),
        },
      ],
    });
    overrideWarnings.push(...rootParamComposed.warnings);
    overrideProvenance[rootName] = rootParamComposed.provenance;

    let rootParams: ResolvedParameterBag;
    try {
      rootParams = deepFreeze(resolveCheckerParams(rootParamDefs, { ...rootParamComposed.values }));
    } catch (error) {
      if (isChekrError(error)) throw error;
      throw parameterValidationError(rootName, errorMessage(error), { cause: error });
    }

    const resolveChildEntry = (
      childNode: CheckerTreeNode,
      childPath: readonly CheckerName[],
    ): ResolvedCheckerEntry | null => {
      const childReg = registration.children?.[childNode.localName];
      if (childReg?.enabled === false) {
        const disabledChecks: readonly (readonly [
          string,
          Readonly<Record<string, RawParameterBag>> | undefined,
        ])[] = [
          [`profile:${invocation?.profile ?? ""}`, profile?.params],
          [`invocation:${invocationName ?? ""}`, invocation?.params],
          ["cli", options.params],
        ];
        for (const [layerLabel, paramMap] of disabledChecks) {
          if (paramsForChecker(paramMap, childNode.name) !== undefined) {
            overrideWarnings.push(staleOverrideWarning(rootName, childNode.name, layerLabel));
          }
        }
        return null;
      }
      if (!isNodeSelected(childNode.name, rootName, requestedSet)) return null;

      const childTarget = toTargetName(childReg?.target ?? registration.target);
      const childIsoComposed = composeLayeredOverrides<{ readonly isolation: IsolationMode }>({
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

      const childParamComposed = composeLayeredOverrides<Record<string, unknown>>({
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
          ...(profile !== undefined && invocation?.profile !== undefined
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
                  specificity: OVERRIDE_SPECIFICITY.PROFILE_CHILD,
                  fields: paramsForChecker(profile.params, childNode.name),
                },
              ]
            : []),
          ...(invocation !== undefined && invocationName !== undefined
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
                  specificity: OVERRIDE_SPECIFICITY.INVOCATION_CHILD,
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
            specificity: OVERRIDE_SPECIFICITY.CLI_CHILD,
            fields: paramsForChecker(options.params, childNode.name),
          },
        ],
      });
      overrideWarnings.push(...childParamComposed.warnings);
      overrideProvenance[childNode.name] = childParamComposed.provenance;

      let childParams: ResolvedParameterBag;
      try {
        childParams = deepFreeze(
          resolveCheckerParams(childParamDefs, { ...childParamComposed.values }),
        );
      } catch (error) {
        if (isChekrError(error)) throw error;
        throw parameterValidationError(childNode.name, errorMessage(error), { cause: error });
      }

      if (!targets.has(childTarget)) {
        targets.set(childTarget, config.targets[childTarget]?.mode ?? "full");
      }

      const entry: ResolvedCheckerEntry = {
        name: childNode.name,
        localName: childNode.localName,
        parent: rootName,
        ...(rootTree.familyType !== undefined ? { familyType: rootTree.familyType } : {}),
        module: rootModule,
        language: loaded.language,
        target: childTarget,
        isolation: childIsolation,
        params: childParams,
        ...(childNode.doc !== undefined ? { doc: childNode.doc } : {}),
        description: childNode.description,
        childPath,
        ...(childNode.scope !== undefined ? { scope: childNode.scope } : {}),
        ...(childNode.cache !== undefined ? { cache: childNode.cache } : {}),
        ...(loaded.compiledHref !== undefined ? { compiledHref: loaded.compiledHref } : {}),
        definition: childNode.definition,
        sourceHash: loaded.sourceHash,
      };
      resolvedCheckers.push(entry);
      return entry;
    };

    if (rootTree.children.length === 0) {
      if (!isNodeSelected(rootName, rootName, requestedSet)) continue;
      if (!targets.has(rootTarget)) {
        targets.set(rootTarget, config.targets[rootTarget]?.mode ?? "full");
      }

      const entry: ResolvedCheckerEntry = {
        name: rootName,
        localName: rootName,
        module: rootModule,
        language: loaded.language,
        target: rootTarget,
        isolation: rootIsolation,
        params: rootParams,
        ...(loaded.doc !== undefined ? { doc: loaded.doc } : {}),
        description: rootTree.description,
        childPath: [],
        ...(rootTree.scope !== undefined ? { scope: rootTree.scope } : {}),
        ...(rootTree.cache !== undefined ? { cache: rootTree.cache } : {}),
        ...(loaded.compiledHref !== undefined ? { compiledHref: loaded.compiledHref } : {}),
        definition: loaded.definition,
        sourceHash: loaded.sourceHash,
      };
      resolvedCheckers.push(entry);
      executionUnits.push({
        kind: "single",
        name: rootName,
        rootName,
        module: rootModule,
        language: loaded.language,
        target: rootTarget,
        isolation: rootIsolation,
        params: rootParams,
        ...(loaded.doc !== undefined ? { doc: loaded.doc } : {}),
        description: rootTree.description,
        childPath: [],
        sourceHash: loaded.sourceHash,
        ...(rootTree.scope !== undefined ? { scope: rootTree.scope } : {}),
        ...(rootTree.cache !== undefined ? { cache: rootTree.cache } : {}),
        ...(loaded.compiledHref !== undefined ? { compiledHref: loaded.compiledHref } : {}),
      });
      familyTrees.push({
        name: rootName,
        ...(loaded.doc !== undefined ? { doc: loaded.doc } : {}),
        description: rootTree.description,
        language: loaded.language,
        children: [],
      });
      continue;
    }

    const enabledChildren: ResolvedCheckerEntry[] = [];
    for (const childNode of rootTree.children) {
      const resolvedChild = resolveChildEntry(childNode, [childNode.localName]);
      if (resolvedChild !== null) enabledChildren.push(resolvedChild);
    }

    const parentDirectlyRunnable =
      typeof loaded.definition.run === "function" &&
      isNodeSelected(rootName, rootName, requestedSet);

    if (!parentDirectlyRunnable && enabledChildren.length === 0) continue;

    if (!targets.has(rootTarget)) {
      targets.set(rootTarget, config.targets[rootTarget]?.mode ?? "full");
    }

    const familyType = rootTree.familyType ?? "group";
    familyTrees.push({
      name: rootName,
      ...(loaded.doc !== undefined ? { doc: loaded.doc } : {}),
      description: rootTree.description,
      language: loaded.language,
      familyType,
      children: enabledChildren.map((child) => ({
        name: child.name,
        localName: child.localName,
        ...(child.doc !== undefined ? { doc: child.doc } : {}),
        description: child.description,
      })),
    });

    if (familyType === "relationship") {
      if (parentDirectlyRunnable) {
        resolvedCheckers.push({
          name: rootName,
          localName: rootName,
          familyType,
          module: rootModule,
          language: loaded.language,
          target: rootTarget,
          isolation: rootIsolation,
          params: rootParams,
          ...(loaded.doc !== undefined ? { doc: loaded.doc } : {}),
          description: rootTree.description,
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
        module: rootModule,
        language: loaded.language,
        target: rootTarget,
        isolation: rootIsolation,
        parentParams: rootParams,
        runParent: parentDirectlyRunnable,
        ...(loaded.doc !== undefined ? { doc: loaded.doc } : {}),
        description: rootTree.description,
        sourceHash: loaded.sourceHash,
        ...(rootTree.cache !== undefined ? { cache: rootTree.cache } : {}),
        ...(loaded.compiledHref !== undefined ? { compiledHref: loaded.compiledHref } : {}),
        children: enabledChildren.map((child) => ({
          name: child.name,
          localName: child.localName,
          parent: rootName,
          familyType: "relationship" as const,
          module: child.module,
          language: child.language,
          target: child.target,
          isolation: child.isolation,
          params: child.params,
          ...(child.doc !== undefined ? { doc: child.doc } : {}),
          description: child.description,
          childPath: child.childPath,
          sourceHash: child.sourceHash,
          ...(child.scope !== undefined ? { scope: child.scope } : {}),
          ...(child.cache !== undefined ? { cache: child.cache } : {}),
        })),
      });
    } else {
      if (parentDirectlyRunnable) {
        const parentUnit: ResolvedCheckerEntry = {
          name: rootName,
          localName: rootName,
          familyType: "group",
          module: rootModule,
          language: loaded.language,
          target: rootTarget,
          isolation: rootIsolation,
          params: rootParams,
          ...(loaded.doc !== undefined ? { doc: loaded.doc } : {}),
          description: rootTree.description,
          childPath: [],
          definition: loaded.definition,
          sourceHash: loaded.sourceHash,
        };
        resolvedCheckers.push(parentUnit);
        executionUnits.push({
          kind: "single",
          name: parentUnit.name,
          rootName,
          familyType: "group",
          module: parentUnit.module,
          language: parentUnit.language,
          target: parentUnit.target,
          isolation: parentUnit.isolation,
          params: parentUnit.params,
          ...(parentUnit.doc !== undefined ? { doc: parentUnit.doc } : {}),
          description: parentUnit.description,
          childPath: [],
          sourceHash: parentUnit.sourceHash,
          ...(rootTree.scope !== undefined ? { scope: rootTree.scope } : {}),
          ...(rootTree.cache !== undefined ? { cache: rootTree.cache } : {}),
          ...(loaded.compiledHref !== undefined ? { compiledHref: loaded.compiledHref } : {}),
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
          ...(child.doc !== undefined ? { doc: child.doc } : {}),
          description: child.description,
          childPath: child.childPath,
          sourceHash: child.sourceHash,
          ...(child.scope !== undefined ? { scope: child.scope } : {}),
          ...(child.cache !== undefined ? { cache: child.cache } : {}),
          ...(child.compiledHref !== undefined ? { compiledHref: child.compiledHref } : {}),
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
    cache: options.cache ?? config.cache ?? true,
    ...((options.timeoutMs ?? config.timeoutMs) !== undefined
      ? { timeoutMs: options.timeoutMs ?? config.timeoutMs }
      : {}),
    ...(invocationName !== undefined ? { invocation: toInvocationName(invocationName) } : {}),
    warnings: overrideWarnings,
    provenance: deepFreeze(overrideProvenance),
  };
}
