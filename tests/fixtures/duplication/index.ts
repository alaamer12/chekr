// @ts-nocheck - user-land checker fixture; intentionally untyped babel-AST code, exercised via runtime loading tests.
import { createHash } from "node:crypto";
import { defineChecker } from "../../../src/contracts/index.ts";
import { checkerConfig } from "./config.ts";
import { parseFile } from "./extractor.ts";
import { normalizeFn } from "./normalizer.ts";
import { functionPairKey, runAnalysis } from "./pipeline.ts";

const CACHE_SCHEMA = 2;
const CACHE_PREFIX = "function-analysis:v2:";
const FUNCTION_KINDS = new Set([
  "named",
  "arrow",
  "method",
  "object-method",
  "getter",
  "setter",
  "constructor",
  "nested",
  "iife",
  "returned",
]);

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function compareFunctions(left, right) {
  return (
    compareText(left.file, right.file) ||
    compareText(left.name ?? "", right.name ?? "") ||
    left.startLine - right.startLine ||
    left.startColumn - right.startColumn ||
    left.endLine - right.endLine ||
    left.endColumn - right.endColumn ||
    compareText(left.kind, right.kind)
  );
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isPosition(value, allowZero = false) {
  return Number.isSafeInteger(value) && value >= (allowZero ? 0 : 1);
}

function isNormalizedStatement(value) {
  return (
    isRecord(value) &&
    typeof value.raw === "string" &&
    typeof value.normalized === "string" &&
    isPosition(value.startLine, true) &&
    isPosition(value.endLine, true) &&
    (value.unwrapped
      ? value.stmtIndex === undefined ||
        (Number.isSafeInteger(value.stmtIndex) && value.stmtIndex >= 0)
      : Number.isSafeInteger(value.stmtIndex) && value.stmtIndex >= 0) &&
    typeof value.unwrapped === "boolean" &&
    Number.isFinite(value.simPenalty) &&
    value.simPenalty >= 0 &&
    Number.isSafeInteger(value.unwrapDepth) &&
    value.unwrapDepth >= 0
  );
}

function isCachedFunction(value) {
  return (
    isRecord(value) &&
    FUNCTION_KINDS.has(value.kind) &&
    (typeof value.name === "string" || value.name === null) &&
    typeof value.file === "string" &&
    typeof value.source === "string" &&
    isPosition(value.startLine) &&
    isPosition(value.endLine) &&
    value.endLine >= value.startLine &&
    isPosition(value.startColumn) &&
    isPosition(value.endColumn) &&
    isStringArray(value.modifiers) &&
    typeof value.isAsync === "boolean" &&
    typeof value.isGenerator === "boolean" &&
    isStringArray(value.params) &&
    isStringArray(value.bodyStmts) &&
    isRecord(value.parent) &&
    (typeof value.parent.kind === "string" || value.parent.kind === null) &&
    (typeof value.parent.name === "string" || value.parent.name === null) &&
    Array.isArray(value.normalized) &&
    value.normalized.every(isNormalizedStatement)
  );
}

function isPrepared(value) {
  return (
    isRecord(value) &&
    value.schema === CACHE_SCHEMA &&
    isRecord(value.config) &&
    Array.isArray(value.functions) &&
    value.functions.every(isCachedFunction) &&
    Array.isArray(value.diagnostics)
  );
}

function isParserDiagnostic(value) {
  return (
    isRecord(value) &&
    value.code === "parser-fallback" &&
    typeof value.message === "string" &&
    (value.line === undefined || isPosition(value.line)) &&
    (value.column === undefined || isPosition(value.column)) &&
    isRecord(value.metadata)
  );
}

function isCachedAnalysis(value) {
  return (
    isRecord(value) &&
    value.schema === CACHE_SCHEMA &&
    Array.isArray(value.functions) &&
    value.functions.every(isCachedFunction) &&
    Array.isArray(value.parserDiagnostics) &&
    value.parserDiagnostics.every(isParserDiagnostic)
  );
}

function hashText(text) {
  return createHash("sha256").update(text).digest("hex");
}

function cacheKey(contentHash) {
  return `${CACHE_PREFIX}${contentHash}`;
}

async function readCache(cache, key) {
  try {
    return await cache.get(key);
  } catch {
    return undefined;
  }
}

async function writeCache(cache, key, analysis) {
  try {
    await cache.set(key, analysis);
  } catch {
    // Cache persistence is optional; indexing must not depend on it.
  }
}

function unavailableDiagnostic(file) {
  const code = file.status === "deleted" ? "file-deleted" : "file-unreadable";
  return {
    code,
    file: file.path,
    message: `Cannot index ${file.status} file "${file.path}".`,
    metadata: { status: file.status },
  };
}

function validateConfigOverrides(value) {
  if (value === undefined) return;
  if (!isRecord(value)) throw new TypeError("config must be an object");
  if (value.scope !== undefined && !["file", "directory", "codebase"].includes(value.scope)) {
    throw new TypeError('config.scope must be "file", "directory", or "codebase"');
  }
  for (const key of ["crossClass", "crossFile", "crossParent"]) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") {
      throw new TypeError(`config.${key} must be a boolean`);
    }
  }

  for (const section of [
    "include",
    "exclude",
    "subBlock",
    "wholeFunction",
    "normalize",
    "report",
  ]) {
    if (value[section] !== undefined && !isRecord(value[section])) {
      throw new TypeError(`config.${section} must be an object`);
    }
  }
  for (const key of ["minBodyStmts", "maxBodyStmts"]) {
    const number = value.include?.[key];
    if (number !== undefined && (!Number.isSafeInteger(number) || number < 0)) {
      throw new TypeError(`config.include.${key} must be a non-negative integer`);
    }
  }
  for (const key of ["kinds", "modifiers", "namePatterns", "filePatterns"]) {
    const list = value.include?.[key];
    if (list !== undefined && !isStringArray(list)) {
      throw new TypeError(`config.include.${key} must be an array of strings`);
    }
  }
  for (const key of ["namePatterns", "filePatterns"]) {
    const list = value.exclude?.[key];
    if (list !== undefined && !isStringArray(list)) {
      throw new TypeError(`config.exclude.${key} must be an array of strings`);
    }
  }
  for (const key of ["testFiles", "generatedFiles"]) {
    if (value.exclude?.[key] !== undefined && typeof value.exclude[key] !== "boolean") {
      throw new TypeError(`config.exclude.${key} must be a boolean`);
    }
  }
  for (const [section, key] of [
    ["subBlock", "minCoverage"],
    ["subBlock", "stmtThreshold"],
    ["wholeFunction", "threshold"],
    ["report", "threshold"],
  ]) {
    const number = value[section]?.[key];
    if (number !== undefined && (!Number.isFinite(number) || number < 0 || number > 1)) {
      throw new TypeError(`config.${section}.${key} must be between 0 and 1`);
    }
  }
  for (const key of ["enabled"]) {
    for (const section of ["subBlock", "wholeFunction"]) {
      if (value[section]?.[key] !== undefined && typeof value[section][key] !== "boolean") {
        throw new TypeError(`config.${section}.${key} must be a boolean`);
      }
    }
  }
  const minStatements = value.subBlock?.minStmts;
  if (minStatements !== undefined && (!Number.isSafeInteger(minStatements) || minStatements < 0)) {
    throw new TypeError("config.subBlock.minStmts must be a non-negative integer");
  }
  const maxFindings = value.report?.maxFindings;
  if (maxFindings !== undefined && (!Number.isSafeInteger(maxFindings) || maxFindings < 0)) {
    throw new TypeError("config.report.maxFindings must be a non-negative integer");
  }
  for (const key of ["includeWhole", "includeSubBlock", "groupByFile"]) {
    if (value.report?.[key] !== undefined && typeof value.report[key] !== "boolean") {
      throw new TypeError(`config.report.${key} must be a boolean`);
    }
  }
  for (const key of [
    "variableNames",
    "paramNames",
    "stringLiterals",
    "numericLiterals",
    "typeAnnotations",
    "comments",
    "optionalChaining",
    "semicolons",
  ]) {
    if (value.normalize?.[key] !== undefined && typeof value.normalize[key] !== "boolean") {
      throw new TypeError(`config.normalize.${key} must be a boolean`);
    }
  }
}

function resolvedConfig(params) {
  validateConfigOverrides(params.config);
  return checkerConfig(params.config ?? {});
}

function normalizeForCache(fn) {
  const normalized = normalizeFn(fn, fn._config);
  delete fn._source;
  delete fn.bodyAstNodes;
  delete fn.bodyNode;
  delete fn.enclosingFn;
  delete fn.depth;
  delete fn._config;
  fn.normalized = normalized;
  return fn;
}

function pairIssue(left, right, match) {
  const pairHash = createHash("sha256").update(functionPairKey(left, right)).digest("hex");
  const issueId = `duplicate-function:${pairHash.slice(0, 24)}`;
  const leftName = left.name ?? "(anonymous)";
  const rightName = right.name ?? "(anonymous)";
  const leftRange = `L${left.startLine}-${left.endLine}`;
  const rightRange = `L${right.startLine}-${right.endLine}`;
  const details = [];
  if (match.bestBlock) {
    details.push(
      `sub-block ${match.bestBlock.length} statements, ` +
        `coverage ${Math.round(match.bestBlock.coverage_A * 100)}% / ` +
        `${Math.round(match.bestBlock.coverage_B * 100)}%`,
    );
  }
  if (match.wholeSim > 0) details.push(`whole-function similarity ${match.wholeSim.toFixed(3)}`);

  const occurrence = (fn, role) => ({
    file: fn.file,
    line: fn.startLine,
    column: fn.startColumn,
    endLine: fn.endLine,
    endColumn: fn.endColumn,
    role,
    functionName: fn.name ?? "(anonymous)",
    metadata: { kind: fn.kind, normalizedStatementCount: fn.normalized.length },
  });

  return {
    issueId,
    rule: "duplicate-function-body",
    message:
      `Functions "${leftName}" (${left.file}:${leftRange}) and ` +
      `"${rightName}" (${right.file}:${rightRange}) are duplicated ` +
      `(score ${match.combinedScore.toFixed(3)}${details.length > 0 ? `; ${details.join("; ")}` : ""}).`,
    severity: "warning",
    fixStrategy: "extract-shared-function",
    suppressWhen: "any-occurrence",
    occurrences: [occurrence(left, "original"), occurrence(right, "duplicate")],
    metadata: {
      score: match.combinedScore,
      similarity: match.wholeSim,
      kind: match.kind,
      wholeSimilarity: match.wholeSim,
      subBlockScore: match.subBlockScore,
      subBlock: match.bestBlock,
    },
  };
}

export default defineChecker({
  name: "function-duplication",
  description: "Find fuzzy, whole-function, and sub-block duplication with the Snduk pipeline",
  parameters: {
    config: {
      type: "json",
      default: checkerConfig(),
      description: "Pipeline overrides merged with the Snduk defaults and 0.85 report threshold",
      validate: validateConfigOverrides,
    },
  },
  async prepare({ files, params, signal, progress, cache }) {
    const config = resolvedConfig(params);
    const prepared = {
      schema: CACHE_SCHEMA,
      config,
      functions: [],
      diagnostics: [],
      filesIndexed: 0,
      filesSkipped: 0,
      filesExcluded: 0,
      cacheHits: 0,
      parserFallbacks: 0,
      disposed: false,
    };
    const orderedFiles = [...files].sort((left, right) => compareText(left.path, right.path));

    // Batch-fetch cached file analyses in ONE call when `cache.getMany` is supported
    const keyByFileIndex = new Map();
    const keysToFetch = [];
    for (const [index, file] of orderedFiles.entries()) {
      if (
        file.status === "present" &&
        file.text !== null &&
        !(config.exclude.generatedFiles && file.text.includes("@generated"))
      ) {
        const contentHash = file.contentHash ?? hashText(file.text);
        const key = cacheKey(contentHash);
        keyByFileIndex.set(index, key);
        keysToFetch.push(key);
      }
    }

    let prefetched = null;
    if (keysToFetch.length > 0 && typeof cache?.getMany === "function") {
      try {
        prefetched = await cache.getMany(keysToFetch);
      } catch {
        prefetched = null;
      }
    }

    const pendingWrites = [];
    for (const [index, file] of orderedFiles.entries()) {
      signal.throwIfAborted();
      if (file.status !== "present" || file.text === null) {
        prepared.diagnostics.push(unavailableDiagnostic(file));
        prepared.filesSkipped += 1;
      } else if (config.exclude.generatedFiles && file.text.includes("@generated")) {
        prepared.filesExcluded += 1;
      } else {
        const key = keyByFileIndex.get(index);
        const cached = prefetched !== null ? prefetched.get(key) : await readCache(cache, key);
        if (isCachedAnalysis(cached)) {
          prepared.functions.push(...cached.functions.map((fn) => ({ ...fn, file: file.path })));
          prepared.diagnostics.push(
            ...cached.parserDiagnostics.map((diagnostic) => ({ ...diagnostic, file: file.path })),
          );
          prepared.parserFallbacks += cached.parserDiagnostics.length;
          prepared.cacheHits += 1;
        } else {
          const parsed = parseFile(file.text, file.path, config);
          const functions = parsed.functions.map((fn) => {
            fn._config = config;
            return normalizeForCache(fn);
          });
          prepared.functions.push(...functions.map((fn) => ({ ...fn, file: file.path })));
          prepared.diagnostics.push(
            ...parsed.diagnostics.map((diagnostic) => ({ ...diagnostic, file: file.path })),
          );
          prepared.parserFallbacks += parsed.diagnostics.length;
          const record = {
            schema: CACHE_SCHEMA,
            functions,
            parserDiagnostics: parsed.diagnostics,
          };
          if (typeof cache?.setMany === "function") {
            pendingWrites.push([key, record]);
          } else {
            await writeCache(cache, key, record);
          }
        }
        prepared.filesIndexed += 1;
      }
      progress({ phase: "index", completed: index + 1, total: orderedFiles.length });
    }

    if (pendingWrites.length > 0 && typeof cache?.setMany === "function") {
      try {
        await cache.setMany(pendingWrites);
      } catch {
        // Cache persistence is optional; indexing must not depend on it.
      }
    }

    prepared.functions.sort(compareFunctions);
    return prepared;
  },
  async run({ prepared, signal, progress }) {
    if (!isPrepared(prepared)) {
      throw new TypeError("function-duplication requires state returned by prepare");
    }
    signal.throwIfAborted();
    const functions = prepared.functions.map((fn) => ({ fn, normalized: fn.normalized }));
    const analysis = await runAnalysis(functions, prepared.config, { signal, progress });
    const issues = analysis.findings
      .map((match) => pairIssue(match.fnA, match.fnB, match))
      .sort((left, right) => compareText(left.issueId, right.issueId));
    const sameFilePairs = analysis.findings.filter(
      (match) => match.fnA.file === match.fnB.file,
    ).length;

    return {
      issues,
      diagnostics: [...prepared.diagnostics, ...analysis.diagnostics].map((diagnostic) => ({
        ...diagnostic,
      })),
      stats: {
        filesIndexed: prepared.filesIndexed,
        filesSkipped: prepared.filesSkipped,
        filesExcluded: prepared.filesExcluded,
        cacheHits: prepared.cacheHits,
        parserFallbacks: prepared.parserFallbacks,
        functionsFound: analysis.stats.functionsFound,
        estimatedPairs: analysis.stats.estimatedPairs,
        candidatePairs: analysis.stats.candidatePairs,
        pairsCompared: analysis.stats.pairsCompared,
        pairsSkippedByWrapper: analysis.stats.pairsSkippedByWrapper,
        findingsBeforeCap: analysis.stats.findingsBeforeCap,
        findingsTruncated: analysis.stats.findingsTruncated,
        duplicatePairs: issues.length,
        sameFilePairs,
        crossFilePairs: issues.length - sameFilePairs,
        wholeMatches: analysis.summary.whole,
        subblockMatches: analysis.summary.subblock,
        pairCountWarning: analysis.stats.pairCountWarning,
        pairLimitAborted: analysis.stats.pairLimitAborted,
      },
    };
  },
  dispose(prepared) {
    if (!isRecord(prepared)) return;
    if (Array.isArray(prepared.functions)) prepared.functions.length = 0;
    if (Array.isArray(prepared.diagnostics)) prepared.diagnostics.length = 0;
    prepared.filesIndexed = 0;
    prepared.filesSkipped = 0;
    prepared.filesExcluded = 0;
    prepared.cacheHits = 0;
    prepared.parserFallbacks = 0;
    prepared.disposed = true;
  },
});
