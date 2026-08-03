import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chunk, resolveStepConfig, resolveSubCheckerConfig, toAbsolute } from "../helpers/index.js";
import { dim, fail, parseIgnoreDirectives, warn } from "../utils/index.js";
import { isMeshResult } from "../utils/mesh-optimizer.js";
import { AnalysisRecorder } from "./analysis/recorder.js";
import {
  contentHash,
  findCacheMetaByCommit,
  findMostRecentCacheMeta,
  findMostRecentStepCache,
  findStepCacheByCommit,
  formatIncrementalCacheBanner,
  getBranchCacheMeta,
  getChangedPathsSince,
  isStepCacheValid,
  needsRepoLevelCheck,
  parseModifiedPathsFromStatus,
  partitionFilesByCache,
  saveStepCache,
  shortHead,
  stepCachePath,
} from "./git/diff-cache.js";
import { diffPaths, getGitContext, isGitAvailable } from "./git/git-service.js";
import { createGraphEngine } from "./graph/engine.js";
import { checkBigRepo, resolveCGCConfig } from "./graph/index.js";
import { createQueryContext } from "./graph/query.js";
import { clearProgress, renderProgress, setProgressContext } from "./progress.js";
import { printStepResult, printViolations } from "./reporter/default.js";
import { scanFiles } from "./scanner.js";
import { normalizeViolation, normalizeViolations } from "./violation.js";

/**
 * @typedef {object} StepResult
 * @property {string} id
 * @property {number} step
 * @property {string} name
 * @property {'pass' | 'fail' | 'skip'} status
 * @property {Array<Record<string, unknown>>} violations
 * @property {Array<Record<string, unknown>>} suppressedFindings
 * @property {Array<Record<string, unknown>>} diagnostics
 * @property {{ checked: number, skipped: number, filesInScope: number, ignored?: number, fullyCached?: boolean, optimize?: boolean, meshSkippedPairs?: number, pairStats?: PairStats }} cacheInfo
 */

/**
 * Pair-space accounting reported by O(N²) repo checks, so a speedup claim can be
 * backed by pairs actually skipped rather than by a clock alone.
 * @typedef {object} PairStats
 * @property {number} candidatePairs
 * @property {number} graphPrunedPairs
 * @property {number} comparisonsRun
 * @property {boolean} graphPruningActive
 */

/** @type {import('./git/git-service.js').GitContext | null} */
let _activeGitContext = null;

/** @type {string | null} */
let _activeStepId = null;

/** @type {string[]} */
let _activeScopedFiles = [];

/** @type {Record<string, string>} */
let _activeCachedFiles = {};

/** @type {Array<{ file: string, source: string }>} */
let _activeCheckedFiles = [];

/** @type {unknown[]} */
let _activeViolations = [];

/** @type {boolean} */
let _cacheEnabled = false;

/** @type {string} */
let _activeCacheDir = "";

/** @type {boolean} */
let _cancelled = false;

/**
 * Returns true if the user has pressed Ctrl+C and the run is being aborted.
 * Repo-level checks (e.g. check_code_duplication) should poll this inside
 * their batch loops and return early when it is true.
 * @returns {boolean}
 */
export function isCancelled() {
  return _cancelled;
}

/**
 * @param {string[]} scopedFiles
 * @param {Array<{ file: string, source: string }>} checkedFiles
 * @param {Record<string, string>} cachedFiles
 * @returns {Record<string, string>}
 */
function buildFilesForCache(scopedFiles, checkedFiles, cachedFiles) {
  const filesForCache = {};
  const checkedByFile = new Map(checkedFiles.map((entry) => [entry.file, entry]));

  for (const file of scopedFiles) {
    const checked = checkedByFile.get(file);
    if (checked) {
      filesForCache[file] = contentHash(checked.source);
    } else if (cachedFiles?.[file]) {
      filesForCache[file] = cachedFiles[file];
    }
  }
  return filesForCache;
}

/**
 * @param {string} cacheDirRel
 * @returns {string[]}
 */
function cacheExemptPrefixes(cacheDirRel) {
  const normalized = cacheDirRel.replace(/\\/g, "/").replace(/^\.\//, "");
  return [`${normalized}/`, ".chekr-cache/"];
}

/**
 * @typedef {object} PreparedStep
 * @property {import('./loader.js').LoadedCheck} check
 * @property {Record<string, unknown>} resolvedConfig
 * @property {string[]} files
 * @property {string[]} toCheck
 * @property {string[]} skipped
 * @property {Record<string, string>} cachedFileHashes
 * @property {unknown[]} cachedViolations
 * @property {Map<string, string>} currentHashes
 * @property {boolean} stepCacheHit
 * @property {boolean} useCache
 * @property {Set<string>} modifiedPaths
 * @property {number} stepNum
 * @property {string} cacheDir
 * @property {boolean} optimize
 */

/**
 * Run a single check step.
 * @param {object} params
 * @param {import('./loader.js').LoadedCheck} params.check
 * @param {Record<string, unknown>} params.globalConfig
 * @param {Record<string, unknown>} [params.cliStepPatch]
 * @param {import('./git/git-service.js').GitContext | null} [params.gitContext]
 * @param {Set<string>} [params.modifiedPaths]
 * @param {number} [params.stepNumber]
 * @returns {Promise<StepResult>}
 */
export async function runStep({
  check,
  globalConfig,
  cliStepPatch = {},
  gitContext = null,
  modifiedPaths = new Set(),
  stepNumber = 1,
}) {
  const prepared = await prepareStep({
    check,
    globalConfig,
    cliStepPatch,
    gitContext,
    modifiedPaths,
    stepNumber,
  });

  _activeGitContext = gitContext;

  return executeStep(prepared, globalConfig, gitContext);
}

/**
 * @param {object} params
 * @param {import('./loader.js').LoadedCheck} params.check
 * @param {Record<string, unknown>} params.globalConfig
 * @param {Record<string, unknown>} [params.cliStepPatch]
 * @param {import('./git/git-service.js').GitContext | null} [params.gitContext]
 * @param {Set<string>} [params.modifiedPaths]
 * @param {number} [params.stepNumber]
 * @returns {Promise<PreparedStep>}
 */
export async function prepareStep({
  check,
  globalConfig,
  cliStepPatch = {},
  gitContext = null,
  modifiedPaths = new Set(),
  stepNumber = 1,
}) {
  const stepOverrides = check.config ?? { id: check.id };
  const resolved = resolveStepConfig(globalConfig, stepOverrides, cliStepPatch, check.ruleConfig);
  const cwd = /** @type {string} */ (globalConfig.cwd ?? process.cwd());
  const optimize = resolved.optimize === true;
  const stepNum = check.step ?? stepNumber;

  const files = await scanFiles(resolved, globalConfig);
  let toCheck = files;
  let skipped = [];
  const violations = [];

  const useCache = globalConfig.cache !== false && gitContext;
  let cachedFileHashes = {};
  let cachedViolations = [];
  let stepCacheHit = false;
  const currentHashes = new Map();
  let cacheDir = "";

  _activeStepId = check.id;
  _activeScopedFiles = files;
  _activeCheckedFiles = [];
  _activeViolations = violations;
  _activeCachedFiles = {};

  if (useCache) {
    cacheDir = toAbsolute(/** @type {string} */ (globalConfig.cacheDir ?? ".chekr-cache"), cwd);
    _activeCacheDir = cacheDir;

    const gitContext = await getGitContext(cwd);
    const branchMeta = await getBranchCacheMeta(cacheDir, gitContext);
    const _cachePath = stepCachePath(cacheDir, gitContext, check.id);

    // 1. Find the best cache for the exact commit across ALL folders
    let stepCache = await findStepCacheByCommit(cacheDir, check.id, gitContext.head);

    if (!stepCache?.meta?.head) {
      // 2. Fallback to the most recent cache available anywhere (for diffing)
      stepCache = await findMostRecentStepCache(cacheDir, check.id);
    }

    stepCacheHit = isStepCacheValid(stepCache, gitContext);

    if (stepCacheHit) {
      cachedFileHashes = stepCache?.files ?? {};
      cachedViolations = stepCache?.violations ?? [];

      const modifiedInScope = files.filter(
        (f) => modifiedPaths.has(f) && cachedFileHashes[f] !== undefined,
      );

      await Promise.all(
        modifiedInScope.map(async (filePath) => {
          try {
            const source = await readFile(toAbsolute(filePath, cwd), "utf8");
            currentHashes.set(filePath, contentHash(source));
          } catch {
            // unreadable
          }
        }),
      );

      const partition = partitionFilesByCache(
        files,
        cachedFileHashes,
        modifiedPaths,
        currentHashes,
      );
      toCheck = partition.toCheck;
      skipped = partition.skipped;
    }
  }

  return {
    check,
    resolvedConfig: resolved,
    files,
    toCheck,
    skipped,
    cachedFileHashes,
    cachedViolations,
    currentHashes,
    stepCacheHit,
    useCache: !!useCache,
    modifiedPaths,
    stepNum,
    cacheDir,
    optimize,
    violations,
  };
}

/**
 * Single source of truth for the object handed to check functions.
 *
 * Both the repo-level and the per-file call sites build their context here so
 * the two can never drift apart again — a missing `graph` key on the repo-level
 * context is exactly what made Code Graph Context invisible to `repoFn` checks.
 *
 * @param {object} params
 * @param {Record<string, any>} params.resolved resolved step config
 * @param {string} params.cwd
 * @param {Record<string, any>} params.globalConfig
 * @param {string} params.checkId
 * @param {number} params.stepNum
 * @param {import('chekr').Violation[]} params.violations sink for `report()`
 * @param {Record<string, unknown>} [params.extra] call-site-specific additions
 * @returns {Record<string, any>}
 */
function buildCheckContext({ resolved, cwd, globalConfig, checkId, stepNum, violations, extra }) {
  return {
    ignoreMarker: resolved.ignoreMarker,
    options: resolved.options ?? {},
    config: resolved.config ?? {},
    cwd,
    stepConfig: resolved,
    checkId,
    graph: globalConfig._graphQueryContext || null,
    report: (v) => {
      violations.push(...normalizeViolations(v, { checkId, step: stepNum }));
    },
    ...extra,
  };
}

/**
 * @param {PreparedStep} prepared
 * @param {Record<string, unknown>} globalConfig
 * @param {import('./git/git-service.js').GitContext | null} [gitContext]
 * @returns {Promise<StepResult>}
 */
export async function executeStep(prepared, globalConfig, gitContext = null) {
  const {
    check,
    resolvedConfig: resolved,
    files,
    toCheck,
    skipped,
    cachedFileHashes,
    cachedViolations,
    currentHashes,
    stepCacheHit,
    useCache,
    modifiedPaths,
    stepNum,
    cacheDir,
    optimize,
    violations,
  } = prepared;

  const cwd = /** @type {string} */ (globalConfig.cwd ?? process.cwd());

  const suppressedFindings = [];
  const diagnostics = [];
  let fullyCached = false;

  _activeStepId = check.id;
  _activeScopedFiles = files;
  _activeCheckedFiles = [];
  _activeViolations = violations;
  _activeCachedFiles = cachedFileHashes;

  let runRepo = false;
  let meshSkippedPairs = 0;
  /** @type {PairStats | undefined} */
  let pairStats;
  const repoFn = check.repoFn;
  const checkProject = check.checkProject;
  const hasRepoCheck = typeof repoFn === "function" || typeof checkProject === "function";

  if (hasRepoCheck) {
    runRepo =
      !useCache ||
      !gitContext ||
      needsRepoLevelCheck(files, cachedFileHashes, modifiedPaths, currentHashes);
  }

  // With `optimize: true` the repo check restores its own cache hits through
  // `mesh.complete()` — but only if it actually runs. When the step is fully
  // cached the check is skipped, so the cached violations must be restored here
  // or the step silently reports zero findings.
  if (useCache && stepCacheHit && (!optimize || !runRepo)) {
    const restoredViolations = cachedViolations
      .map((v) => normalizeViolation(v, { checkId: check.id, step: stepNum }))
      .filter((v) => v !== null);
    const skippedSet = new Set(skipped);
    violations.push(
      ...restoredViolations.filter((v) => {
        const vFiles = /** @type {string[]} */ (v._files ?? [/** @type {string} */ (v.file)]);
        return vFiles.every((f) => skippedSet.has(f));
      }),
    );
  }

  if (hasRepoCheck) {
    if (runRepo) {
      const context = buildCheckContext({
        resolved,
        cwd,
        globalConfig,
        checkId: check.id,
        stepNum,
        violations,
        extra: {
          optimize,
          unmodifiedFiles: new Set(prepared.skipped),
          cachedViolations,
        },
      });

      const onProgress =
        typeof repoFn === "function"
          ? (done, total) => {
              renderProgress(done, total);
            }
          : undefined;

      if (typeof repoFn === "function") {
        const scanPath = /** @type {string} */ (globalConfig.scanPath ?? ".");
        const rawResult = repoFn(scanPath, files, onProgress, context);
        const result = rawResult instanceof Promise ? await rawResult : rawResult;

        if (optimize && !isMeshResult(result)) {
          globalConfig.logger?.warn(
            warn(
              `\u26a1 optimize: true on ${check.id} but createMeshOptimizer() was not used — pair skipping disabled`,
            ),
          );
        }

        if (result && typeof result === "object" && "violations" in result) {
          const payload =
            /** @type {{ violations: unknown, meshSkippedPairs?: number } & Partial<PairStats>} */ (
              result
            );
          violations.push(
            ...normalizeViolations(payload.violations, { checkId: check.id, step: stepNum }),
          );
          meshSkippedPairs = payload.meshSkippedPairs ?? 0;
          if (typeof payload.candidatePairs === "number") {
            pairStats = {
              candidatePairs: payload.candidatePairs,
              graphPrunedPairs: payload.graphPrunedPairs ?? 0,
              comparisonsRun: payload.comparisonsRun ?? 0,
              graphPruningActive: payload.graphPruningActive === true,
            };
          }
        } else {
          violations.push(...normalizeViolations(result, { checkId: check.id, step: stepNum }));
        }
      } else if (typeof checkProject === "function") {
        const fileMap = {};
        let readCount = 0;
        const sourcesToRead = files;

        for (const filePath of sourcesToRead) {
          const absolute = toAbsolute(filePath, cwd);
          const source = await readFile(absolute, "utf8");
          fileMap[filePath] = source;
          readCount++;
          setProgressContext(check.id, false);
          renderProgress(readCount, sourcesToRead.length);
        }

        clearProgress();

        const rawResult = checkProject(fileMap, context);
        const result = rawResult instanceof Promise ? await rawResult : rawResult;
        violations.push(...normalizeViolations(result, { checkId: check.id, step: stepNum }));
      }

      clearProgress();
      setProgressContext(check.id, false);

      // Populate _activeCheckedFiles so repo-level checks can be cached properly
      if (useCache && _activeCheckedFiles.length === 0 && files.length > 0) {
        for (const filePath of files) {
          if (!cachedFileHashes[filePath]) {
            try {
              const absolute = toAbsolute(filePath, cwd);
              const source = await readFile(absolute, "utf8");
              _activeCheckedFiles.push({ file: filePath, source });
            } catch {
              // ignore unreadable files
            }
          }
        }
      }
    }
  }

  const context = buildCheckContext({
    resolved,
    cwd,
    globalConfig,
    checkId: check.id,
    stepNum,
    violations,
  });

  const concurrency = /** @type {number} */ (resolved.concurrency ?? globalConfig.concurrency ?? 4);
  const parallel = globalConfig.parallel !== false;

  const runFile = async (filePath) => {
    const absolute = toAbsolute(filePath, cwd);
    const source = await readFile(absolute, "utf8");
    const fn = check.fn;

    const contextWithFile = {
      ...context,
      report: (v) => {
        violations.push(
          ...normalizeViolations(v, {
            filePath,
            checkId: check.id,
            step: stepNum,
          }),
        );
      },
    };

    let fileViolations;
    if (fn.length >= 3) {
      fileViolations = await fn(source, filePath, contextWithFile);
    } else {
      fileViolations = await fn(source, filePath);
    }

    const entry = { file: filePath, source };
    _activeCheckedFiles.push(entry);

    if (Array.isArray(fileViolations)) {
      violations.push(
        ...normalizeViolations(fileViolations, {
          filePath,
          checkId: check.id,
          step: stepNum,
        }),
      );
    }
  };

  if (toCheck.length > 0) {
    let checkedCount = 0;

    const trackProgress = () => {
      checkedCount++;
      setProgressContext(check.id, false);
      renderProgress(checkedCount, toCheck.length);
    };

    if (parallel && concurrency > 1) {
      const batches = chunk(toCheck, concurrency);
      for (const batch of batches) {
        await Promise.all(
          batch.map(async (filePath) => {
            await runFile(filePath);
            trackProgress();
          }),
        );
      }
    } else {
      for (const filePath of toCheck) {
        await runFile(filePath);
        trackProgress();
      }
    }

    clearProgress();
  }

  fullyCached =
    useCache &&
    stepCacheHit &&
    toCheck.length === 0 &&
    !runRepo &&
    files.length > 0 &&
    skipped.length === files.length;

  if (useCache && gitContext) {
    const cachePath = stepCachePath(cacheDir, gitContext, check.id);
    const filesForCache = buildFilesForCache(files, _activeCheckedFiles, cachedFileHashes);
    _activeCachedFiles = filesForCache;
    if (!fullyCached) {
      await saveStepCache(cachePath, gitContext, filesForCache, violations);
    }
  }

  const sourceByFile = new Map(_activeCheckedFiles.map((entry) => [entry.file, entry.source]));
  const allRaw = [...violations];
  const processedViolations = [];
  violations.length = 0;

  for (const violation of allRaw) {
    const filePath = typeof violation.file === "string" ? violation.file : undefined;
    const source = filePath ? sourceByFile.get(filePath) : undefined;
    if (!source || typeof violation.line !== "number") {
      processedViolations.push(violation);
      continue;
    }

    const parsed = parseIgnoreDirectives(source, { marker: resolved.ignoreMarker });
    diagnostics.push(
      ...parsed.diagnostics.map((diagnostic) => ({ ...diagnostic, file: filePath })),
    );
    const matching = parsed.directives.filter(
      (directive) =>
        directive.line === violation.line &&
        (directive.inline || directive.legacy) &&
        (directive.legacy ||
          directive.selectors.some(
            (selector) =>
              selector === "all" ||
              (selector.kind === "id" && selector.value === check.id) ||
              (selector.kind === "step" && selector.value === stepNum),
          )),
    );

    if (matching.length > 0 || parsed.ignoredLines.has(violation.line)) {
      suppressedFindings.push({
        ...violation,
        suppressed: true,
        suppression: {
          checkId: check.id,
          step: stepNum,
          directives: matching,
        },
      });
    } else {
      processedViolations.push(violation);
    }
  }

  violations.push(...processedViolations);
  _activeViolations = violations;

  return {
    id: check.id,
    step: stepNum,
    name: check.id,
    status: violations.length > 0 ? "fail" : "pass",
    violations,
    suppressedFindings,
    diagnostics,
    config: resolved,
    cacheInfo: {
      checked: toCheck.length,
      skipped: skipped.length,
      filesInScope: files.length,
      ignored: new Set(suppressedFindings.map((s) => s.file)).size,
      fullyCached,
      optimize,
      meshSkippedPairs,
      pairStats,
    },
  };
}

/**
 * Execute a configured checker family and aggregate child results.
 * @param {PreparedStep} prepared
 * @param {Record<string, unknown>} globalConfig
 * @param {import('./git/git-service.js').GitContext | null} gitContext
 * @param {import('./loader.js').LoadedCheck[]} checks
 * @returns {Promise<StepResult>}
 */
async function executeFamily(prepared, globalConfig, gitContext, checks) {
  const children = Array.isArray(prepared.resolvedConfig.subCheckers)
    ? prepared.resolvedConfig.subCheckers
    : [];
  if (children.length === 0) {
    const parent = await executeStep(prepared, globalConfig, gitContext);
    return { ...parent, parentId: null, depth: 0, children: [] };
  }

  const childParams = children.map((childConfig, index) => {
    const child = checks.find((candidate) => candidate.id === childConfig.id);
    if (!child) throw new Error(`Configured sub-checker ${childConfig.id} was not loaded`);
    return {
      check: { ...child, config: resolveSubCheckerConfig(prepared.resolvedConfig, childConfig) },
      globalConfig,
      gitContext,
      modifiedPaths: prepared.modifiedPaths,
      stepNumber: prepared.stepNum,
      index,
    };
  });

  /** @type {StepResult[]} */
  const childResults = [];
  let parent;
  if (prepared.resolvedConfig.parallel_family === true) {
    const parentPromise = executeStep(prepared, globalConfig, gitContext);
    const childPromises = childParams.map(async (params) => {
      const childPrepared = await prepareStep(params);
      return executeStep(childPrepared, globalConfig, gitContext);
    });
    const [p, ...settledChildren] = await Promise.all([parentPromise, ...childPromises]);
    parent = p;
    childResults.push(...settledChildren);
  } else {
    parent = await executeStep(prepared, globalConfig, gitContext);
    for (const params of childParams) {
      const childPrepared = await prepareStep(params);
      const childResult = await executeStep(childPrepared, globalConfig, gitContext);
      childResults.push(childResult);
      if (
        childResult.status === "fail" &&
        (childPrepared.resolvedConfig.bail ?? globalConfig.bail) !== false
      ) {
        break;
      }
    }
  }

  const normalizedChildren = childResults.map((result) => ({
    ...result,
    parentId: prepared.check.id,
    depth: 1,
    children: [],
  }));
  const violations = [
    ...parent.violations,
    ...normalizedChildren.flatMap((result) => result.violations),
  ];

  // Aggregate cacheInfo
  const allResults = [parent, ...normalizedChildren];
  const aggregatedCacheInfo = {
    checked: allResults.reduce((sum, r) => sum + r.cacheInfo.checked, 0),
    skipped: allResults.reduce((sum, r) => sum + r.cacheInfo.skipped, 0),
    filesInScope: new Set(allResults.flatMap((r) => r.cacheInfo.filesInScope)).size,
    ignored: new Set(allResults.flatMap((r) => r.suppressedFindings.map((s) => s.file))).size,
    fullyCached: allResults.every((r) => r.cacheInfo.fullyCached),
    optimize: parent.cacheInfo.optimize,
    meshSkippedPairs: allResults.reduce((sum, r) => sum + (r.cacheInfo.meshSkippedPairs || 0), 0),
  };

  return {
    ...parent,
    status: violations.length > 0 ? "fail" : "pass",
    violations,
    parentId: null,
    depth: 0,
    children: normalizedChildren,
    cacheInfo: aggregatedCacheInfo,
  };
}

/**
 * Run all steps with bail support.
 * @param {object} params
 * @param {import('./loader.js').LoadedCheck[]} params.checks
 * @param {Record<string, unknown>} params.globalConfig
 * @returns {Promise<StepResult[]>}
 */
export async function runSteps({ checks, globalConfig }) {
  const cwd = /** @type {string} */ (globalConfig.cwd ?? process.cwd());
  const cacheDirRel = /** @type {string} */ (globalConfig.cacheDir ?? ".chekr-cache");
  const verbose = globalConfig.verbose === true;
  const quiet =
    globalConfig.reportFile != null && String(globalConfig.reportFile).endsWith(".json");

  /** @type {import('./git/git-service.js').GitContext | null} */
  let gitContext = null;
  let modifiedPaths = new Set();
  _cacheEnabled = globalConfig.cache !== false;

  if (_cacheEnabled) {
    const gitOk = await isGitAvailable(cwd);
    if (!gitOk) {
      if (verbose) {
        globalConfig.logger?.warn(
          warn("git not found or not a repository — running full scan without cache."),
        );
      }
      _cacheEnabled = false;
    } else {
      gitContext = await getGitContext(cwd);
      if (gitContext) {
        modifiedPaths = parseModifiedPathsFromStatus(
          gitContext.status,
          cacheExemptPrefixes(cacheDirRel),
        );

        const cacheDir = toAbsolute(cacheDirRel, cwd);
        _activeCacheDir = cacheDir;
        _activeGitContext = gitContext;

        // ── 1. Try current-branch cache first ──────────────────────────────
        let branchMeta = await getBranchCacheMeta(cacheDir, gitContext);

        // ── 2. Same commit across branches → reuse cache ─────────────────────
        if (!branchMeta || branchMeta.head !== gitContext.head) {
          const crossBranchMeta = await findCacheMetaByCommit(cacheDir, gitContext.head);
          if (crossBranchMeta) {
            // Exact same commit: no diff needed, everything is up to date
            branchMeta = crossBranchMeta;
          }
        }

        // ── 3. No exact match anywhere → fallback to most recent cache for diffing ─
        if (!branchMeta) {
          branchMeta = await findMostRecentCacheMeta(cacheDir);
        }

        // ── 4. Different commit → compute diff and optionally warn ──────────
        if (branchMeta?.head && branchMeta.head !== gitContext.head) {
          const diffSet = await getChangedPathsSince(branchMeta.head, gitContext.head, (from, to) =>
            diffPaths(from, to, cwd),
          );
          if (diffSet) {
            for (const p of diffSet) {
              modifiedPaths.add(p);
            }

            // Large-diff countdown warning
            const largeDiffThreshold = /** @type {number} */ (
              globalConfig.largeDiffThreshold ?? 20
            );
            const keepOn = globalConfig.keepOn === true || process.argv.includes("--keep-on");
            if (!keepOn && diffSet.size > largeDiffThreshold) {
              const msg =
                `\n⚠️  Large diff detected: ${diffSet.size} files changed since cached commit ${shortHead(branchMeta.head)}.\n` +
                "   Cache will be invalidated in 5 seconds. Run with --keep-on to skip this warning.\n";
              globalConfig.logger?.warn(warn(msg));

              for (let i = 5; i > 0; i--) {
                globalConfig.logger?.warn(warn(`   Invalidating in ${i}...`));
                await new Promise((r) => setTimeout(r, 1000));
              }
              branchMeta = null;
              gitContext.forceFullScan = true;
            }
          } else {
            if (verbose) {
              globalConfig.logger?.warn(
                warn("Failed to diff against cached commit. Falling back to full scan."),
              );
            }
            branchMeta = null;
            gitContext.forceFullScan = true;
          }
        }

        if (!quiet || verbose) {
          globalConfig.logger?.info(
            dim(formatIncrementalCacheBanner(gitContext, branchMeta, modifiedPaths.size)),
          );
        }
      }
    }
  }

  // ── Code Graph Context (experimental) ─────────────────────────────────────
  const experimentalConfig = globalConfig.experimental;
  const cgcUserConfig =
    experimentalConfig && typeof experimentalConfig === "object"
      ? experimentalConfig.codeGraph
      : undefined;
  const cgcConfig = resolveCGCConfig(cgcUserConfig);

  /** @type {import('./graph/engine.js').GraphEngine | null} */
  let graphEngine = null;

  if (cgcConfig.enabled && cgcConfig.autoIndex) {
    // Auto-index: update graph before running checks
    try {
      const graphDir = resolve(cwd, cgcConfig.persistDir);
      graphEngine = await createGraphEngine(graphDir);
      if (graphEngine.isAvailable()) {
        globalConfig._graphQueryContext = createQueryContext(graphEngine);
        if (verbose) {
          console.log(dim("Code graph: active (auto-index enabled)."));
        }
      }
    } catch {
      // Graph unavailable — continue without it
    }
  } else if (cgcConfig.enabled) {
    // Graph enabled but auto-index off: try to open existing graph read-only
    try {
      const graphDir = resolve(cwd, cgcConfig.persistDir);
      graphEngine = await createGraphEngine(graphDir, { readOnly: true });
      if (graphEngine.isAvailable() && graphEngine.getManifest()?.fileCount > 0) {
        globalConfig._graphQueryContext = createQueryContext(graphEngine);
        if (verbose) {
          console.log(dim("Code graph: active (using existing index)."));
        }
      }
    } catch {
      // Continue without graph
    }
  } else if (cgcConfig.suggestIndexing && !quiet) {
    // Not enabled — check if we should suggest it
    // (deferred until after files are scanned in first step)
  }

  /**
   * Release the graph engine. Idempotent: repeated calls are a no-op so the DB
   * directory is never left locked, whether we exit normally, bail, or SIGINT.
   * @returns {Promise<void>}
   */
  const closeGraphEngine = async () => {
    const engine = graphEngine;
    if (!engine) return;
    graphEngine = null;
    globalConfig._graphQueryContext = null;
    try {
      await engine.close();
    } catch {
      // Closing a graph we can no longer reach must never fail the run.
    }
  };

  const sigintHandler = () => {
    _cancelled = true;
    clearProgress();
    void closeGraphEngine();
    if (_cacheEnabled && _activeGitContext && _activeStepId) {
      globalConfig.logger?.warn(warn(`\nInterrupted ${_activeStepId}! Run aborted.\n`));
    }
    // We don't process.exit(1) here anymore to allow finally block (flush) to run.
  };

  process.on("SIGINT", sigintHandler);

  const results = [];
  let stepNumber = 1;
  const analysisFile = /** @type {string | undefined} */ (globalConfig.analysisFile);
  const analysisConfig = /** @type {object | undefined} */ (globalConfig.analysis);
  const recorder = new AnalysisRecorder(cwd, analysisFile, analysisConfig);
  let bigRepoSuggestionShown = false;

  try {
    const preparationPromises = checks.map((check, i) =>
      prepareStep({
        check,
        globalConfig,
        gitContext: _cacheEnabled ? gitContext : null,
        modifiedPaths,
        stepNumber: check.step ?? stepNumber + i,
      }),
    );

    const preparedSteps = await Promise.all(preparationPromises);

    _activeGitContext = gitContext;

    for (const prepared of preparedSteps) {
      if (_cancelled) break;
      const startTime = Date.now();
      const result = await executeFamily(prepared, globalConfig, gitContext, checks);
      const duration = Date.now() - startTime;

      printStepResult(
        result.step,
        result.name,
        result.violations,
        result.cacheInfo,
        result.children,
      );

      const failedFiles = new Set();
      for (const v of result.violations) {
        if (v.file) failedFiles.add(v.file);
      }

      recorder.recordStep({
        stepId: /** @type {import('chekr').CheckId} */ (result.id),
        stepNumber: result.step,
        name: result.name,
        status: result.status,
        duration,
        filesChecked: result.cacheInfo.filesInScope,
        totalViolations: result.violations.length,
        ignoreCount: result.cacheInfo.ignored || 0,
        config: result.config,
        children: result.children?.map((child) => ({
          stepId: child.id,
          stepNumber: child.step,
          name: child.name,
          status: child.status,
          timestamp: new Date().toISOString(),
          duration: 0, // Duration per child is not tracked separately currently in executeFamily
          filesChecked: child.cacheInfo.filesInScope,
          passCount:
            child.cacheInfo.filesInScope - child.violations.length - (child.cacheInfo.ignored || 0),
          failCount: new Set(child.violations.map((v) => v.file)).size,
          ignoreCount: child.cacheInfo.ignored || 0,
          totalViolations: child.violations.length,
          config: child.config,
        })),
        failedFiles,
      });

      results.push(result);

      // Big-repo suggestion (once, after first step so we have file counts)
      if (!bigRepoSuggestionShown && !cgcConfig.enabled && result.cacheInfo?.filesInScope) {
        const { isBig, message } = checkBigRepo(result.cacheInfo.filesInScope, cgcConfig);
        if (isBig && message) {
          globalConfig.logger?.info(`\n${dim(message)}\n`);
          bigRepoSuggestionShown = true;
        }
      }

      const bail = prepared.resolvedConfig.bail ?? globalConfig.bail;
      if (result.status === "fail" && bail !== false) {
        if (!quiet) {
          printViolations(result.violations);
          globalConfig.logger?.error(
            fail(
              `\n${result.violations.length} violations found. Fix Step ${result.step} before continuing.`,
            ),
          );
        }
        break;
      }

      stepNumber += 1;
    }
  } finally {
    await recorder.flush();
    process.removeListener("SIGINT", sigintHandler);
    // Clear references to free memory
    _activeGitContext = null;
    _activeStepId = null;
    _activeScopedFiles = [];
    _activeCachedFiles = {};
    _activeCheckedFiles = [];
    _activeViolations = [];

    await closeGraphEngine();
  }

  return results;
}
