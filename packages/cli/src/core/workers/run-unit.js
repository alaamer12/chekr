import { performance } from "node:perf_hooks";
import {
  checkerDisposeError,
  checkerRuntimeError,
  parentPrepareError,
  serializeError,
} from "../../errors/index.js";
import { applySuppression, normalizeCheckerResult } from "../../model/index.js";
import { createCheckerCache } from "../cache/checker-cache.js";
import { loadChecker } from "../checkers/load-checker.js";

function resolveDefinitionByPath(rootDefinition, childPath) {
  let current = rootDefinition;
  for (const segment of childPath) {
    if (!current.children) {
      throw new Error(`Cannot resolve child "${segment}" on checker "${current.name}"`);
    }
    if (Array.isArray(current.children)) {
      const found = current.children.find(
        (item) => item.name === segment || item.name.endsWith(`/${segment}`),
      );
      if (!found) throw new Error(`Child checker "${segment}" not found under "${current.name}"`);
      current = found;
    } else {
      const found = current.children[segment];
      if (!found) throw new Error(`Child checker "${segment}" not found under "${current.name}"`);
      current = found;
    }
  }
  return current;
}

function countPresentFiles(files) {
  let count = 0;
  for (const file of files) {
    if (file.status === "present") count += 1;
  }
  return count;
}

async function runLeafDefinition({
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
  onProgress,
  onEvent,
  workerId,
  parentPrepared,
}) {
  const startTime = performance.now();
  const filesScanned = countPresentFiles(files);
  onEvent?.({
    type: "checker-start",
    checker: checkerName,
    parent: parentName,
    familyType,
    doc,
    description,
    filesTotal: files.length,
    workerId,
  });

  if (signal.aborted) {
    const durationMs = Math.round(performance.now() - startTime);
    const summary = {
      name: checkerName,
      ...(parentName !== undefined ? { parent: parentName } : {}),
      ...(familyType !== undefined ? { familyType } : {}),
      ...(doc !== undefined ? { doc } : {}),
      description,
      status: "skipped",
      issueIds: [],
      durationMs,
      filesScanned: 0,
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

  const warnings = [];
  const cache = createCheckerCache({
    cwd,
    checkerName,
    checkerSourceHash: sourceHash,
    params,
    targetName,
    targetFingerprint,
    version,
    onWarning: (warning) => warnings.push(warning),
  });
  const progress = (update) => onProgress?.(checkerName, update);
  const input = {
    cwd,
    files,
    params,
    signal,
    progress,
    cache,
    ...(parentPrepared !== undefined ? { parentPrepared } : {}),
  };

  let prepared;
  let summary;
  const issues = [];
  const errors = [];
  const diagnostics = [];
  const suppressedIssues = [];
  const suppressedOccurrences = [];
  let cancelled = false;

  try {
    prepared = definition.prepare ? await definition.prepare(input) : parentPrepared;
    const rawResult = await definition.run({ ...input, prepared });
    const normalized = normalizeCheckerResult(checkerName, rawResult);
    const suppressed = applySuppression(normalized.issues, filesByPath, "@chekr-ignore");

    issues.push(...suppressed.issues);
    diagnostics.push(
      ...normalized.diagnostics.map((diagnostic) => ({ ...diagnostic, checker: checkerName })),
      ...suppressed.diagnostics.map((diagnostic) => ({ ...diagnostic, checker: checkerName })),
    );
    warnings.push(
      ...suppressed.diagnostics.map((diagnostic) => ({
        ...diagnostic,
        checker: checkerName,
      })),
    );
    suppressedIssues.push(...suppressed.suppressedIssues);
    suppressedOccurrences.push(...suppressed.suppressedOccurrences);

    const durationMs = Math.round(performance.now() - startTime);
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
    const durationMs = Math.round(performance.now() - startTime);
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
    if (definition.dispose) {
      try {
        await definition.dispose(prepared);
      } catch (error) {
        if (!signal.aborted) {
          const structured = checkerDisposeError(checkerName, error);
          errors.push(serializeError(structured, { includeInternal: debug, checker: checkerName }));
          if (summary) summary.status = "error";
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

export async function runExecutionUnit({
  unit,
  cwd,
  targetsByName,
  fingerprintsByTarget,
  failFast,
  debug = false,
  version,
  signal,
  onProgress,
  onEvent,
  workerId = 0,
}) {
  const loaded = await loadChecker(unit.module, cwd);

  if (unit.kind === "single") {
    const files = targetsByName[unit.target] ?? [];
    const filesByPath = new Map(files.map((file) => [file.path, file]));
    const definition = resolveDefinitionByPath(loaded.definition, unit.childPath ?? []);
    const outcome = await runLeafDefinition({
      checkerName: unit.name,
      parentName: unit.parent,
      familyType: unit.familyType,
      doc: unit.doc,
      description: unit.description,
      definition,
      sourceHash: unit.sourceHash,
      params: unit.params,
      targetName: unit.target,
      targetFingerprint: fingerprintsByTarget[unit.target] ?? "",
      files,
      filesByPath,
      cwd,
      version,
      signal,
      debug,
      onProgress,
      onEvent,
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

  const summaries = [];
  const issues = [];
  const errors = [];
  const warnings = [];
  const diagnostics = [];
  const suppressedIssues = [];
  const suppressedOccurrences = [];
  let cancelled = false;

  const parentFiles = targetsByName[unit.target] ?? [];
  const parentFilesByPath = new Map(parentFiles.map((file) => [file.path, file]));
  const parentCache = createCheckerCache({
    cwd,
    checkerName: unit.name,
    checkerSourceHash: unit.sourceHash,
    params: unit.parentParams,
    targetName: unit.target,
    targetFingerprint: fingerprintsByTarget[unit.target] ?? "",
    version,
    onWarning: (warning) => warnings.push(warning),
  });

  onEvent?.({
    type: "family-start",
    checker: unit.name,
    familyType: "relationship",
    doc: unit.doc,
    description: unit.description,
    workerId,
  });

  let parentPrepared;
  let parentPrepareFailed = false;

  try {
    if (loaded.definition.prepare) {
      try {
        parentPrepared = await loaded.definition.prepare({
          cwd,
          files: parentFiles,
          params: unit.parentParams,
          signal,
          progress: (update) => onProgress?.(unit.name, update),
          cache: parentCache,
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
          const skipped = {
            name: child.name,
            parent: unit.name,
            familyType: "relationship",
            ...(child.doc !== undefined ? { doc: child.doc } : {}),
            description: child.description,
            status: "skipped",
            issueIds: [],
            durationMs: 0,
            filesScanned: 0,
            reason: signal.aborted ? "cancelled" : "parent-prepare-failed",
          };
          summaries.push(skipped);
          onEvent?.({ type: "checker-end", checker: child.name, summary: skipped, workerId });
        }
      }
    }

    if (!parentPrepareFailed) {
      let stopRemaining = false;

      if (unit.runParent && typeof loaded.definition.run === "function") {
        const parentOutcome = await runLeafDefinition({
          checkerName: unit.name,
          parentName: undefined,
          familyType: "relationship",
          doc: unit.doc,
          description: unit.description,
          definition: {
            ...loaded.definition,
            prepare: undefined,
            dispose: undefined,
          },
          sourceHash: unit.sourceHash,
          params: unit.parentParams,
          targetName: unit.target,
          targetFingerprint: fingerprintsByTarget[unit.target] ?? "",
          files: parentFiles,
          filesByPath: parentFilesByPath,
          cwd,
          version,
          signal,
          debug,
          onProgress,
          onEvent,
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

      for (const child of unit.children) {
        if (signal.aborted || cancelled || stopRemaining) {
          const reason = signal.aborted || cancelled ? "cancelled" : "fail-fast";
          if (reason === "cancelled") cancelled = true;
          const skippedSummary = {
            name: child.name,
            parent: unit.name,
            familyType: "relationship",
            ...(child.doc !== undefined ? { doc: child.doc } : {}),
            description: child.description,
            status: "skipped",
            issueIds: [],
            durationMs: 0,
            filesScanned: 0,
            reason,
          };
          summaries.push(skippedSummary);
          onEvent?.({ type: "checker-end", checker: child.name, summary: skippedSummary, workerId });
          continue;
        }

        const childFiles = targetsByName[child.target] ?? [];
        const childFilesByPath =
          child.target === unit.target
            ? parentFilesByPath
            : new Map(childFiles.map((file) => [file.path, file]));
        const childDef = resolveDefinitionByPath(loaded.definition, child.childPath);
        const childOutcome = await runLeafDefinition({
          checkerName: child.name,
          parentName: unit.name,
          familyType: "relationship",
          doc: child.doc,
          description: child.description,
          definition: childDef,
          sourceHash: child.sourceHash,
          params: child.params,
          targetName: child.target,
          targetFingerprint: fingerprintsByTarget[child.target] ?? "",
          files: childFiles,
          filesByPath: childFilesByPath,
          cwd,
          version,
          signal,
          debug,
          onProgress,
          onEvent,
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
  } finally {
    if (loaded.definition.dispose) {
      try {
        await loaded.definition.dispose(parentPrepared);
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
