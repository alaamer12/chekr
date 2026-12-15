import { performance } from "node:perf_hooks";
import {
  checkerDisposeError,
  checkerRuntimeError,
  parentPrepareError,
  serializeError,
} from "../../errors/index.ts";
import { applySuppression, normalizeCheckerResult } from "../../model/index.ts";
import {
  type AbsolutePath,
  type AnyCheckerDescriptor,
  type CanonicalIssue,
  type CheckerName,
  type CheckerSummary,
  type ChekrWarning,
  type DescriptionText,
  type Diagnostic,
  type DocstringText,
  type ExecutionUnit,
  type FamilyType,
  type FileSnapshot,
  type Occurrence,
  type PackageVersion,
  type PreparedState,
  type ProgressUpdate,
  type RelativePosixPath,
  type ResolvedParameterBag,
  type RootCheckerName,
  type RunEvent,
  type SerializedError,
  type SourceHash,
  type TargetFingerprint,
  type TargetName,
  toDurationMs,
  toErrorCode,
  toExternalMessage,
  toFileCount,
  toFixMessage,
  toWorkerId,
  type WorkerId,
} from "../../types/index.ts";
import { createCheckerCache } from "../cache/checker-cache.ts";
import { RunMemoryCache } from "../cache/run-memory.ts";
import type { ChekrIndexStore } from "../cache/sqlite-store.ts";
import { importCompiledCheckerDefinition, loadChecker } from "../checkers/load-checker.ts";
import { mapConcurrent } from "../concurrency/limit.ts";
import type { UnitExecutionOutcome } from "./messages.ts";

function resolveDefinitionByPath(
  rootDefinition: AnyCheckerDescriptor,
  childPath: readonly string[],
): AnyCheckerDescriptor {
  let current = rootDefinition;
  for (const segment of childPath) {
    if (current.children === undefined) {
      throw new Error(`Cannot resolve child "${segment}" on checker "${current.name}"`);
    }
    if (Array.isArray(current.children)) {
      const found = current.children.find(
        (item) => item.name === segment || item.name.endsWith(`/${segment}`),
      );
      if (found === undefined) {
        throw new Error(`Child checker "${segment}" not found under "${current.name}"`);
      }
      current = found;
    } else {
      const found = (current.children as Readonly<Record<string, AnyCheckerDescriptor>>)[segment];
      if (found === undefined) {
        throw new Error(`Child checker "${segment}" not found under "${current.name}"`);
      }
      current = found;
    }
  }
  return current;
}

function countPresentFiles(files: readonly FileSnapshot[]): number {
  let count = 0;
  for (const file of files) {
    if (file.status === "present") count += 1;
  }
  return count;
}

function diagnosticToWarning(diagnostic: Diagnostic, checkerName: CheckerName): ChekrWarning {
  const code =
    diagnostic.code !== undefined ? toErrorCode(diagnostic.code) : toErrorCode("SUP-101");
  const message = toExternalMessage(diagnostic.externalMessage ?? diagnostic.message);
  return Object.freeze({
    code,
    origin: diagnostic.origin ?? "external",
    severity: diagnostic.severity ?? "warning",
    category: "suppression" as const,
    message,
    externalMessage: message,
    ...(diagnostic.fixMessage !== undefined
      ? { fixMessage: toFixMessage(diagnostic.fixMessage) }
      : {}),
    checker: checkerName,
    ...(diagnostic.file !== undefined ? { file: diagnostic.file as RelativePosixPath } : {}),
    ...(diagnostic.line !== undefined ? { line: diagnostic.line } : {}),
  });
}

interface LeafRunInput {
  readonly checkerName: CheckerName;
  readonly parentName?: RootCheckerName;
  readonly familyType?: FamilyType;
  readonly doc?: DocstringText;
  readonly description: DescriptionText;
  readonly definition: AnyCheckerDescriptor;
  readonly sourceHash: SourceHash;
  readonly params: ResolvedParameterBag;
  readonly targetName: TargetName;
  readonly targetFingerprint: TargetFingerprint;
  readonly files: readonly FileSnapshot[];
  readonly filesByPath: ReadonlyMap<string, FileSnapshot>;
  readonly cwd: AbsolutePath;
  readonly version: PackageVersion;
  readonly signal: AbortSignal;
  readonly debug: boolean;
  readonly cacheEnabled: boolean;
  readonly envFingerprint: string;
  readonly store?: ChekrIndexStore;
  readonly memory: RunMemoryCache;
  readonly onProgress?: (checker: CheckerName, update: ProgressUpdate) => void;
  readonly onEvent?: (event: RunEvent) => void;
  readonly workerId: WorkerId;
  readonly parentPrepared?: PreparedState;
}

interface LeafOutcome {
  readonly summary: CheckerSummary;
  readonly issues: readonly CanonicalIssue[];
  readonly errors: readonly SerializedError[];
  readonly warnings: readonly ChekrWarning[];
  readonly diagnostics: readonly Diagnostic[];
  readonly suppressedIssues: readonly CanonicalIssue[];
  readonly suppressedOccurrences: readonly Occurrence[];
  readonly cancelled: boolean;
}

async function runLeafDefinition(leaf: LeafRunInput): Promise<LeafOutcome> {
  const {
    checkerName,
    parentName,
    familyType,
    doc,
    description,
    definition,
    sourceHash,
    params,
    targetName,
    targetFingerprint,
    files,
    filesByPath,
    cwd,
    version,
    signal,
    debug,
    cacheEnabled,
    envFingerprint,
    store,
    memory,
    onProgress,
    onEvent,
    workerId,
    parentPrepared,
  } = leaf;

  const startTime = performance.now();
  const filesScanned = toFileCount(countPresentFiles(files));
  onEvent?.({
    type: "checker-start",
    checker: checkerName,
    ...(parentName !== undefined ? { parent: parentName } : {}),
    ...(familyType !== undefined ? { familyType } : {}),
    ...(doc !== undefined ? { doc } : {}),
    description,
    filesTotal: toFileCount(files.length),
    workerId,
  });

  if (signal.aborted) {
    const durationMs = toDurationMs(performance.now() - startTime);
    const summary: CheckerSummary = {
      name: checkerName,
      ...(parentName !== undefined ? { parent: parentName } : {}),
      ...(familyType !== undefined ? { familyType } : {}),
      ...(doc !== undefined ? { doc } : {}),
      description,
      status: "skipped",
      issueIds: [],
      durationMs,
      filesScanned: toFileCount(0),
      reason: "cancelled",
    };
    onEvent?.({ type: "checker-end", checker: checkerName, summary, workerId });
    return {
      summary,
      issues: [],
      errors: [],
      warnings: [],
      diagnostics: [],
      suppressedIssues: [],
      suppressedOccurrences: [],
      cancelled: true,
    };
  }

  const warnings: ChekrWarning[] = [];
  const cache = createCheckerCache({
    cwd,
    checkerName,
    checkerSourceHash: sourceHash,
    params,
    targetName,
    targetFingerprint,
    version,
    envFingerprint,
    enabled: cacheEnabled && definition.cache !== false,
    ...(store !== undefined ? { store } : {}),
    onWarning: (warning) => warnings.push(warning),
  });
  const progress = (update: ProgressUpdate): void => onProgress?.(checkerName, update);
  const input = {
    cwd,
    files,
    params,
    signal,
    progress,
    cache,
    memory,
    ...(parentPrepared !== undefined ? { parentPrepared } : {}),
  };

  let prepared: PreparedState;
  let summary: CheckerSummary | undefined;
  const issues: CanonicalIssue[] = [];
  const errors: SerializedError[] = [];
  const diagnostics: Diagnostic[] = [];
  const suppressedIssues: CanonicalIssue[] = [];
  const suppressedOccurrences: Occurrence[] = [];
  let cancelled = false;

  try {
    prepared = definition.prepare !== undefined ? await definition.prepare(input) : parentPrepared;
    if (definition.run === undefined) {
      throw new TypeError(`Checker "${checkerName}" has no run() function`);
    }
    const rawResult = await definition.run({ ...input, prepared });
    const normalized = normalizeCheckerResult(checkerName, rawResult);
    const suppressed = applySuppression(
      normalized.issues,
      filesByPath,
      "@chekr-ignore",
      (file, marker) => memory.getSuppressions(file, marker),
    );

    issues.push(...suppressed.issues);
    diagnostics.push(
      ...normalized.diagnostics.map((diagnostic) => ({ ...diagnostic, checker: checkerName })),
      ...suppressed.diagnostics.map((diagnostic) => ({ ...diagnostic, checker: checkerName })),
    );
    warnings.push(
      ...suppressed.diagnostics.map((diagnostic) => diagnosticToWarning(diagnostic, checkerName)),
    );
    suppressedIssues.push(...suppressed.suppressedIssues);
    suppressedOccurrences.push(...suppressed.suppressedOccurrences);

    const durationMs = toDurationMs(performance.now() - startTime);
    summary = {
      name: checkerName,
      ...(parentName !== undefined ? { parent: parentName } : {}),
      ...(familyType !== undefined ? { familyType } : {}),
      ...(doc !== undefined ? { doc } : {}),
      description,
      status: suppressed.issues.length > 0 ? "failed" : "passed",
      issueIds: suppressed.issues.map((issue) => issue.id),
      durationMs,
      filesScanned,
    };
  } catch (error) {
    const durationMs = toDurationMs(performance.now() - startTime);
    if (signal.aborted) {
      cancelled = true;
      summary = {
        name: checkerName,
        ...(parentName !== undefined ? { parent: parentName } : {}),
        ...(familyType !== undefined ? { familyType } : {}),
        ...(doc !== undefined ? { doc } : {}),
        description,
        status: "skipped",
        issueIds: [],
        durationMs,
        filesScanned,
        reason: "cancelled",
      };
    } else {
      const structured = checkerRuntimeError(checkerName, error);
      errors.push(serializeError(structured, { includeInternal: debug, checker: checkerName }));
      summary = {
        name: checkerName,
        ...(parentName !== undefined ? { parent: parentName } : {}),
        ...(familyType !== undefined ? { familyType } : {}),
        ...(doc !== undefined ? { doc } : {}),
        description,
        status: "error",
        issueIds: [],
        durationMs,
        filesScanned,
      };
    }
  } finally {
    if (definition.dispose !== undefined) {
      try {
        await definition.dispose(prepared);
      } catch (error) {
        if (!signal.aborted) {
          const structured = checkerDisposeError(checkerName, error);
          errors.push(serializeError(structured, { includeInternal: debug, checker: checkerName }));
          if (summary !== undefined) {
            summary = { ...summary, status: "error" };
          }
        }
      }
    }
  }

  onEvent?.({ type: "checker-end", checker: checkerName, summary, workerId });

  return {
    summary,
    issues,
    errors,
    warnings,
    diagnostics,
    suppressedIssues,
    suppressedOccurrences,
    cancelled,
  };
}

async function resolveRootDefinition(
  unit: ExecutionUnit,
  cwd: AbsolutePath,
): Promise<AnyCheckerDescriptor> {
  // Fast path: import pre-compiled URL prepared by Main Thread (zero re-walk / zero re-transpile!)
  if (unit.compiledHref !== undefined) {
    return importCompiledCheckerDefinition(unit.compiledHref, unit.module);
  }
  const loaded = await loadChecker(unit.module, cwd);
  return loaded.definition;
}

export interface RunExecutionUnitOptions {
  readonly unit: ExecutionUnit;
  readonly cwd: AbsolutePath;
  readonly targetsByName: Readonly<Record<string, readonly FileSnapshot[]>>;
  readonly fingerprintsByTarget: Readonly<Record<string, TargetFingerprint>>;
  readonly failFast: boolean;
  readonly debug?: boolean;
  readonly cacheEnabled?: boolean;
  readonly envFingerprint?: string;
  readonly store?: ChekrIndexStore;
  readonly memory?: RunMemoryCache;
  readonly version: PackageVersion;
  readonly signal: AbortSignal;
  readonly onProgress?: (checker: CheckerName, update: ProgressUpdate) => void;
  readonly onEvent?: (event: RunEvent) => void;
  readonly workerId?: WorkerId;
}

export async function runExecutionUnit(
  options: RunExecutionUnitOptions,
): Promise<UnitExecutionOutcome> {
  const {
    unit,
    cwd,
    targetsByName,
    fingerprintsByTarget,
    failFast,
    debug = false,
    cacheEnabled = true,
    envFingerprint = "",
    store,
    memory = new RunMemoryCache(),
    version,
    signal,
    onProgress,
    onEvent,
    workerId = toWorkerId(0),
  } = options;

  const rootDefinition = await resolveRootDefinition(unit, cwd);

  if (unit.kind === "single") {
    const files = targetsByName[unit.target] ?? [];
    const filesByPath = new Map(files.map((file) => [file.path, file] as const));
    const definition = resolveDefinitionByPath(rootDefinition, unit.childPath);
    const outcome = await runLeafDefinition({
      checkerName: unit.name,
      ...(unit.parent !== undefined ? { parentName: unit.parent } : {}),
      ...(unit.familyType !== undefined ? { familyType: unit.familyType } : {}),
      ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
      description: unit.description,
      definition,
      sourceHash: unit.sourceHash,
      params: unit.params,
      targetName: unit.target,
      targetFingerprint: fingerprintsByTarget[unit.target] ?? ("" as TargetFingerprint),
      files,
      filesByPath,
      cwd,
      version,
      signal,
      debug,
      cacheEnabled,
      envFingerprint,
      ...(store !== undefined ? { store } : {}),
      memory,
      ...(onProgress !== undefined ? { onProgress } : {}),
      ...(onEvent !== undefined ? { onEvent } : {}),
      workerId,
    });

    return {
      summaries: [outcome.summary],
      issues: outcome.issues,
      errors: outcome.errors,
      warnings: outcome.warnings,
      diagnostics: outcome.diagnostics,
      suppressedIssues: outcome.suppressedIssues,
      suppressedOccurrences: outcome.suppressedOccurrences,
      cancelled: outcome.cancelled,
    };
  }

  const summaries: CheckerSummary[] = [];
  const issues: CanonicalIssue[] = [];
  const errors: SerializedError[] = [];
  const warnings: ChekrWarning[] = [];
  const diagnostics: Diagnostic[] = [];
  const suppressedIssues: CanonicalIssue[] = [];
  const suppressedOccurrences: Occurrence[] = [];
  let cancelled = false;

  const parentFiles = targetsByName[unit.target] ?? [];
  const parentFilesByPath = new Map(parentFiles.map((file) => [file.path, file] as const));
  const parentCache = createCheckerCache({
    cwd,
    checkerName: unit.name,
    checkerSourceHash: unit.sourceHash,
    params: unit.parentParams,
    targetName: unit.target,
    targetFingerprint: fingerprintsByTarget[unit.target] ?? ("" as TargetFingerprint),
    version,
    envFingerprint,
    enabled: cacheEnabled && unit.cache !== false,
    ...(store !== undefined ? { store } : {}),
    onWarning: (warning) => warnings.push(warning),
  });

  onEvent?.({
    type: "family-start",
    checker: unit.name,
    familyType: "relationship",
    ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
    description: unit.description,
    workerId,
  });

  let parentPrepared: PreparedState;
  let parentPrepareFailed = false;

  try {
    if (rootDefinition.prepare !== undefined) {
      try {
        parentPrepared = await rootDefinition.prepare({
          cwd,
          files: parentFiles,
          params: unit.parentParams,
          signal,
          progress: (update) => onProgress?.(unit.name, update),
          cache: parentCache,
          memory,
        });
      } catch (error) {
        parentPrepareFailed = true;
        if (signal.aborted) {
          cancelled = true;
        } else {
          const structured = parentPrepareError(unit.name, error);
          errors.push(serializeError(structured, { includeInternal: debug, checker: unit.name }));
        }
        for (const child of unit.children) {
          const skipped: CheckerSummary = {
            name: child.name,
            parent: unit.name,
            familyType: "relationship",
            ...(child.doc !== undefined ? { doc: child.doc } : {}),
            description: child.description,
            status: "skipped",
            issueIds: [],
            durationMs: toDurationMs(0),
            filesScanned: toFileCount(0),
            reason: signal.aborted ? "cancelled" : "parent-prepare-failed",
          };
          summaries.push(skipped);
          onEvent?.({ type: "checker-end", checker: child.name, summary: skipped, workerId });
        }
      }
    }

    if (!parentPrepareFailed) {
      let stopRemaining = false;

      if (unit.runParent && typeof rootDefinition.run === "function") {
        const { prepare: _p, dispose: _d, ...parentWithoutLifecycle } = rootDefinition;
        const parentOutcome = await runLeafDefinition({
          checkerName: unit.name,
          familyType: "relationship",
          ...(unit.doc !== undefined ? { doc: unit.doc } : {}),
          description: unit.description,
          definition: parentWithoutLifecycle,
          sourceHash: unit.sourceHash,
          params: unit.parentParams,
          targetName: unit.target,
          targetFingerprint: fingerprintsByTarget[unit.target] ?? ("" as TargetFingerprint),
          files: parentFiles,
          filesByPath: parentFilesByPath,
          cwd,
          version,
          signal,
          debug,
          cacheEnabled,
          envFingerprint,
          ...(store !== undefined ? { store } : {}),
          memory,
          ...(onProgress !== undefined ? { onProgress } : {}),
          ...(onEvent !== undefined ? { onEvent } : {}),
          workerId,
          parentPrepared,
        });
        summaries.push(parentOutcome.summary);
        issues.push(...parentOutcome.issues);
        errors.push(...parentOutcome.errors);
        warnings.push(...parentOutcome.warnings);
        diagnostics.push(...parentOutcome.diagnostics);
        suppressedIssues.push(...parentOutcome.suppressedIssues);
        suppressedOccurrences.push(...parentOutcome.suppressedOccurrences);
        if (parentOutcome.cancelled) cancelled = true;
        if (
          failFast &&
          (parentOutcome.summary.status === "failed" || parentOutcome.summary.status === "error")
        ) {
          stopRemaining = true;
        }
      }

      if (
        !failFast &&
        !signal.aborted &&
        !cancelled &&
        !stopRemaining &&
        unit.children.length > 1
      ) {
        // Run independent relationship children concurrently against shared read-only parentPrepared
        const childOutcomes = await mapConcurrent(
          unit.children,
          Math.min(4, unit.children.length),
          (child) => {
            const childFiles = targetsByName[child.target] ?? [];
            const childFilesByPath =
              child.target === unit.target
                ? parentFilesByPath
                : new Map(childFiles.map((file) => [file.path, file] as const));
            const childDef = resolveDefinitionByPath(rootDefinition, child.childPath);
            return runLeafDefinition({
              checkerName: child.name,
              parentName: unit.name,
              familyType: "relationship",
              ...(child.doc !== undefined ? { doc: child.doc } : {}),
              description: child.description,
              definition: childDef,
              sourceHash: child.sourceHash,
              params: child.params,
              targetName: child.target,
              targetFingerprint: fingerprintsByTarget[child.target] ?? ("" as TargetFingerprint),
              files: childFiles,
              filesByPath: childFilesByPath,
              cwd,
              version,
              signal,
              debug,
              cacheEnabled,
              envFingerprint,
              ...(store !== undefined ? { store } : {}),
              memory,
              ...(onProgress !== undefined ? { onProgress } : {}),
              ...(onEvent !== undefined ? { onEvent } : {}),
              workerId,
              parentPrepared,
            });
          },
        );
        for (const childOutcome of childOutcomes) {
          summaries.push(childOutcome.summary);
          issues.push(...childOutcome.issues);
          errors.push(...childOutcome.errors);
          warnings.push(...childOutcome.warnings);
          diagnostics.push(...childOutcome.diagnostics);
          suppressedIssues.push(...childOutcome.suppressedIssues);
          suppressedOccurrences.push(...childOutcome.suppressedOccurrences);
          if (childOutcome.cancelled) cancelled = true;
        }
      } else {
        for (const child of unit.children) {
          if (signal.aborted || cancelled || stopRemaining) {
            const reason = signal.aborted || cancelled ? "cancelled" : "fail-fast";
            if (reason === "cancelled") cancelled = true;
            const skippedSummary: CheckerSummary = {
              name: child.name,
              parent: unit.name,
              familyType: "relationship",
              ...(child.doc !== undefined ? { doc: child.doc } : {}),
              description: child.description,
              status: "skipped",
              issueIds: [],
              durationMs: toDurationMs(0),
              filesScanned: toFileCount(0),
              reason,
            };
            summaries.push(skippedSummary);
            onEvent?.({
              type: "checker-end",
              checker: child.name,
              summary: skippedSummary,
              workerId,
            });
            continue;
          }

          const childFiles = targetsByName[child.target] ?? [];
          const childFilesByPath =
            child.target === unit.target
              ? parentFilesByPath
              : new Map(childFiles.map((file) => [file.path, file] as const));
          const childDef = resolveDefinitionByPath(rootDefinition, child.childPath);
          const childOutcome = await runLeafDefinition({
            checkerName: child.name,
            parentName: unit.name,
            familyType: "relationship",
            ...(child.doc !== undefined ? { doc: child.doc } : {}),
            description: child.description,
            definition: childDef,
            sourceHash: child.sourceHash,
            params: child.params,
            targetName: child.target,
            targetFingerprint: fingerprintsByTarget[child.target] ?? ("" as TargetFingerprint),
            files: childFiles,
            filesByPath: childFilesByPath,
            cwd,
            version,
            signal,
            debug,
            cacheEnabled,
            envFingerprint,
            ...(store !== undefined ? { store } : {}),
            memory,
            ...(onProgress !== undefined ? { onProgress } : {}),
            ...(onEvent !== undefined ? { onEvent } : {}),
            workerId,
            parentPrepared,
          });

          summaries.push(childOutcome.summary);
          issues.push(...childOutcome.issues);
          errors.push(...childOutcome.errors);
          warnings.push(...childOutcome.warnings);
          diagnostics.push(...childOutcome.diagnostics);
          suppressedIssues.push(...childOutcome.suppressedIssues);
          suppressedOccurrences.push(...childOutcome.suppressedOccurrences);
          if (childOutcome.cancelled) cancelled = true;
          if (
            failFast &&
            (childOutcome.summary.status === "failed" || childOutcome.summary.status === "error")
          ) {
            stopRemaining = true;
          }
        }
      }
    }
  } finally {
    if (rootDefinition.dispose !== undefined) {
      try {
        await rootDefinition.dispose(parentPrepared);
      } catch (error) {
        if (!signal.aborted) {
          const structured = checkerDisposeError(unit.name, error);
          errors.push(serializeError(structured, { includeInternal: debug, checker: unit.name }));
        }
      }
    }
    onEvent?.({ type: "family-end", checker: unit.name, workerId });
  }

  return {
    summaries,
    issues,
    errors,
    warnings,
    diagnostics,
    suppressedIssues,
    suppressedOccurrences,
    cancelled,
  };
}
