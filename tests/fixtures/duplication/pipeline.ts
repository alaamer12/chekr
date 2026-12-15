// @ts-nocheck - user-land checker fixture; intentionally untyped babel-AST code, exercised via runtime loading tests.
import {
  FP_JACCARD_GATE,
  MAX_PAIR_ABORT,
  MAX_PAIR_WARN,
  STMT_LCS_MAX_LEN,
  W_SUBBLOCK,
  W_WHOLE,
} from "./config.ts";
import { shouldSuppressThinWrapperPair } from "./thin-wrapper.ts";

function hashString(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
    hash >>>= 0;
  }
  return hash;
}

function buildInvertedIndex(functions) {
  const index = new Map();
  for (let functionIndex = 0; functionIndex < functions.length; functionIndex += 1) {
    for (const statement of functions[functionIndex].normalized) {
      const hash = hashString(statement.normalized);
      if (!index.has(hash)) index.set(hash, new Set());
      index.get(hash).add(functionIndex);
    }
  }
  return index;
}

export function shouldComparePair(fnA, fnB, config) {
  if (!config.crossFile && fnA.file !== fnB.file) return false;
  if (
    !config.crossClass &&
    fnA.parent?.kind === "class" &&
    fnB.parent?.kind === "class" &&
    fnA.parent.name &&
    fnB.parent.name &&
    fnA.parent.name !== fnB.parent.name
  ) {
    return false;
  }
  if (!config.crossParent && (fnA.parent?.name ?? null) !== (fnB.parent?.name ?? null)) {
    return false;
  }
  return true;
}

export function generateCandidatePairs(functions, config) {
  if (config.scope !== "codebase") {
    const pairs = [];
    for (let left = 0; left < functions.length; left += 1) {
      for (let right = left + 1; right < functions.length; right += 1) {
        if (shouldComparePair(functions[left].fn, functions[right].fn, config)) {
          pairs.push([left, right]);
        }
      }
    }
    return pairs;
  }

  const pairKeys = new Set();
  for (const functionIndexes of buildInvertedIndex(functions).values()) {
    if (functionIndexes.size < 2) continue;
    const entries = [...functionIndexes];
    for (let left = 0; left < entries.length; left += 1) {
      for (let right = left + 1; right < entries.length; right += 1) {
        const a = entries[left];
        const b = entries[right];
        if (shouldComparePair(functions[a].fn, functions[b].fn, config)) {
          pairKeys.add(`${Math.min(a, b)}:${Math.max(a, b)}`);
        }
      }
    }
  }
  return [...pairKeys]
    .map((key) => key.split(":").map(Number))
    .sort((left, right) => left[0] - right[0] || left[1] - right[1]);
}

function lcsLength(left, right) {
  if (left.length === 0 || right.length === 0) return 0;
  let previous = new Array(right.length + 1).fill(0);
  let current = new Array(right.length + 1).fill(0);

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] =
        left[leftIndex - 1] === right[rightIndex - 1]
          ? previous[rightIndex - 1] + 1
          : Math.max(previous[rightIndex], current[rightIndex - 1]);
    }
    [previous, current] = [current, previous];
    current.fill(0);
  }
  return previous[right.length];
}

function downsample(value, step) {
  const characters = [];
  for (let index = 0; index < value.length; index += step) characters.push(value[index]);
  return characters.join("");
}

export function lcsSim(leftText, rightText) {
  if (leftText.length === 0 && rightText.length === 0) return 1;
  if (leftText.length === 0 || rightText.length === 0) return 0;

  let left = leftText;
  let right = rightText;
  const maxLength = Math.max(left.length, right.length);
  if (maxLength > STMT_LCS_MAX_LEN) {
    const step = Math.ceil(maxLength / STMT_LCS_MAX_LEN);
    left = downsample(left, step);
    right = downsample(right, step);
  }
  return (2 * lcsLength(left, right)) / (left.length + right.length);
}

export function buildMMatrix(statementsA, statementsB) {
  const rows = statementsA.length;
  const columns = statementsB.length;
  const matrix = Array.from({ length: rows }, () => new Array(columns).fill(0));
  const rawMatrix = Array.from({ length: rows }, () => new Array(columns).fill(0));

  for (let left = 0; left < rows; left += 1) {
    for (let right = 0; right < columns; right += 1) {
      const raw = lcsSim(statementsA[left].normalized, statementsB[right].normalized);
      const penalty = (statementsA[left].simPenalty ?? 1) * (statementsB[right].simPenalty ?? 1);
      matrix[left][right] = raw * penalty;
      rawMatrix[left][right] = raw;
    }
  }
  matrix._raw = rawMatrix;
  return matrix;
}

function diagonalSum(matrix, endLeft, endRight, length) {
  let sum = 0;
  for (let offset = 0; offset < length; offset += 1) {
    sum += matrix[endLeft - offset][endRight - offset];
  }
  return sum;
}

export function runContiguousDP(matrix, statementsA, statementsB, config) {
  const rows = statementsA.length;
  const columns = statementsB.length;
  const threshold = config.subBlock.stmtThreshold;
  const dp = Array.from({ length: rows }, () => new Array(columns).fill(0));
  const gate = matrix._raw ?? matrix;
  let bestLength = 0;
  let bestLeft = -1;
  let bestRight = -1;
  let bestDiagonalSum = -1;

  for (let left = 0; left < rows; left += 1) {
    for (let right = 0; right < columns; right += 1) {
      if (gate[left][right] >= threshold) {
        dp[left][right] = (left > 0 && right > 0 ? dp[left - 1][right - 1] : 0) + 1;
        if (dp[left][right] > bestLength) {
          bestLength = dp[left][right];
          bestLeft = left;
          bestRight = right;
          bestDiagonalSum = diagonalSum(matrix, left, right, bestLength);
        } else if (dp[left][right] === bestLength) {
          const sum = diagonalSum(matrix, left, right, bestLength);
          if (sum > bestDiagonalSum) {
            bestLeft = left;
            bestRight = right;
            bestDiagonalSum = sum;
          }
        }
      }
    }
  }

  if (bestLength < config.subBlock.minStmts) return null;
  const startLeft = bestLeft - bestLength + 1;
  const startRight = bestRight - bestLength + 1;
  const coverageLeft = bestLength / rows;
  const coverageRight = bestLength / columns;
  const coverage = Math.max(coverageLeft, coverageRight);
  if (coverage < config.subBlock.minCoverage) return null;

  let similaritySum = 0;
  for (let offset = 0; offset < bestLength; offset += 1) {
    similaritySum += matrix[startLeft + offset][startRight + offset];
  }
  const averageStatementSimilarity = similaritySum / bestLength;
  return {
    startStmtA: startLeft,
    endStmtA: bestLeft,
    startStmtB: startRight,
    endStmtB: bestRight,
    startLineA: statementsA[startLeft]?.startLine ?? 0,
    endLineA: statementsA[bestLeft]?.endLine ?? 0,
    startLineB: statementsB[startRight]?.startLine ?? 0,
    endLineB: statementsB[bestRight]?.endLine ?? 0,
    length: bestLength,
    avgStmtSim: averageStatementSimilarity,
    coverage_A: coverageLeft,
    coverage_B: coverageRight,
    subBlockScore: averageStatementSimilarity * Math.sqrt(coverage),
  };
}

function combinedScore(subBlockScore, subBlockGated, wholeSimilarity, wholeGated) {
  if (subBlockGated && wholeGated) {
    return W_SUBBLOCK * subBlockScore + W_WHOLE * wholeSimilarity;
  }
  if (subBlockGated) return subBlockScore;
  if (wholeGated) return wholeSimilarity;
  return Math.max(subBlockScore, wholeSimilarity);
}

function findingKind(subBlockGated, wholeSimilarity, config) {
  if (subBlockGated && wholeSimilarity >= config.wholeFunction.threshold) {
    return "whole-and-subblock";
  }
  if (subBlockGated) return "subblock";
  if (wholeSimilarity >= config.wholeFunction.threshold) return "whole";
  return "weak";
}

export function comparePair(fnA, normalizedA, fnB, normalizedB, config) {
  if (normalizedA.length === 0 || normalizedB.length === 0) return null;
  const matrix = buildMMatrix(normalizedA, normalizedB);
  let bestBlock = null;
  let subBlockScore = 0;
  let subBlockGated = false;

  if (config.subBlock.enabled) {
    bestBlock = runContiguousDP(matrix, normalizedA, normalizedB, config);
    if (bestBlock) {
      subBlockScore = bestBlock.subBlockScore;
      subBlockGated = true;
    }
  }

  let wholeSimilarity = 0;
  let wholeGated = false;
  if (config.wholeFunction.enabled) {
    const wholeA = normalizedA
      .filter((statement) => !statement.unwrapped)
      .map((statement) => statement.normalized)
      .join("\n");
    const wholeB = normalizedB
      .filter((statement) => !statement.unwrapped)
      .map((statement) => statement.normalized)
      .join("\n");
    wholeSimilarity = lcsSim(wholeA, wholeB);
    wholeGated = wholeSimilarity >= config.wholeFunction.threshold;
  }

  const score = combinedScore(subBlockScore, subBlockGated, wholeSimilarity, wholeGated);
  const kind = findingKind(subBlockGated, wholeSimilarity, config);
  if (kind === "weak") return null;
  return {
    fnA,
    fnB,
    kind,
    combinedScore: score,
    wholeSim: wholeSimilarity,
    subBlockScore,
    bestBlock,
    allBlocks: bestBlock ? [bestBlock] : [],
  };
}

export function suppressContained(blocks) {
  if (blocks.length <= 1) return blocks;
  const sorted = [...blocks].sort((left, right) => right.length - left.length);
  const kept = [sorted[0]];
  for (let index = 1; index < sorted.length; index += 1) {
    const candidate = sorted[index];
    const dominated = kept.some(
      (primary) =>
        (candidate.startStmtA >= primary.startStmtA && candidate.endStmtA <= primary.endStmtA) ||
        (candidate.startStmtB >= primary.startStmtB && candidate.endStmtB <= primary.endStmtB),
    );
    if (!dominated) kept.push(candidate);
  }
  return kept;
}

export function functionPairKey(fnA, fnB) {
  const endpoint = (fn) =>
    JSON.stringify([
      fn.file,
      fn.name,
      fn.startLine,
      fn.startColumn,
      fn.endLine,
      fn.endColumn,
      fn.kind,
    ]);
  return [endpoint(fnA), endpoint(fnB)].sort().join("|");
}

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function emptySummary() {
  return { whole: 0, subblock: 0, byFile: {} };
}

export async function runAnalysis(functions, config, options = {}) {
  const { signal, progress, onDiagnostic } = options;
  const diagnostics = [];
  const emitDiagnostic = (diagnostic) => {
    diagnostics.push(diagnostic);
    onDiagnostic?.(diagnostic);
  };
  const functionsFound = functions.length;
  const estimatedPairs = (functionsFound * (functionsFound - 1)) / 2;
  const pairCountWarning = config.scope === "codebase" && estimatedPairs > MAX_PAIR_WARN;
  const pairLimitAborted = config.scope === "codebase" && estimatedPairs > MAX_PAIR_ABORT;

  if (pairCountWarning) {
    emitDiagnostic({
      code: "pair-count-warning",
      message:
        `Estimated ${estimatedPairs} function pairs exceeds the warning threshold ` +
        `(${MAX_PAIR_WARN}); fingerprint filtering will reduce comparisons.`,
      metadata: {
        estimatedPairs,
        maxPairWarn: MAX_PAIR_WARN,
        fingerprintJaccardGate: FP_JACCARD_GATE,
      },
    });
  }
  if (pairLimitAborted) {
    emitDiagnostic({
      code: "pair-count-limit",
      message:
        `Estimated ${estimatedPairs} function pairs exceeds the safety limit ` +
        `(${MAX_PAIR_ABORT}); comparison was skipped.`,
      metadata: { estimatedPairs, maxPairAbort: MAX_PAIR_ABORT },
    });
    return {
      findings: [],
      summary: emptySummary(),
      diagnostics,
      stats: {
        functionsFound,
        estimatedPairs,
        candidatePairs: 0,
        pairsCompared: 0,
        pairsSkippedByWrapper: 0,
        findingsBeforeCap: 0,
        findingsTruncated: 0,
        pairCountWarning,
        pairLimitAborted,
      },
    };
  }

  signal?.throwIfAborted();
  let candidatePairs = generateCandidatePairs(functions, config);
  if (config.skipPair) {
    candidatePairs = candidatePairs.filter(
      ([left, right]) => !config.skipPair(functions[left].fn.file, functions[right].fn.file),
    );
  }

  const findings = [];
  const batchSize = 32;
  let pairsSkippedByWrapper = 0;
  for (let start = 0; start < candidatePairs.length; start += batchSize) {
    signal?.throwIfAborted();
    await new Promise((resolve) => setImmediate(resolve));
    signal?.throwIfAborted();
    const end = Math.min(start + batchSize, candidatePairs.length);
    for (let index = start; index < end; index += 1) {
      signal?.throwIfAborted();
      const [left, right] = candidatePairs[index];
      const fnA = functions[left].fn;
      const fnB = functions[right].fn;
      if (shouldSuppressThinWrapperPair(fnA, fnB, fnA.source, fnB.source)) {
        pairsSkippedByWrapper += 1;
        continue;
      }
      const match = comparePair(
        fnA,
        functions[left].normalized,
        fnB,
        functions[right].normalized,
        config,
      );
      if (!match || match.combinedScore < config.report.threshold) continue;
      if (match.allBlocks.length > 1) {
        match.allBlocks = suppressContained(match.allBlocks);
        match.bestBlock = match.allBlocks[0] ?? null;
      }
      findings.push(match);
    }
    progress?.({ phase: "compare", completed: end, total: candidatePairs.length });
    signal?.throwIfAborted();
  }

  findings.sort(
    (left, right) =>
      right.combinedScore - left.combinedScore ||
      compareText(functionPairKey(left.fnA, left.fnB), functionPairKey(right.fnA, right.fnB)),
  );
  const findingsBeforeCap = findings.length;
  const cappedFindings = findings.slice(0, config.report.maxFindings);
  const findingsTruncated = findingsBeforeCap - cappedFindings.length;
  if (findingsTruncated > 0) {
    emitDiagnostic({
      code: "findings-truncated",
      message:
        `Reporting ${cappedFindings.length} of ${findingsBeforeCap} findings because ` +
        `maxFindings is ${config.report.maxFindings}.`,
      metadata: {
        findingsBeforeCap,
        maxFindings: config.report.maxFindings,
        findingsTruncated,
      },
    });
  }

  const summary = emptySummary();
  for (const finding of cappedFindings) {
    if (finding.kind === "whole" || finding.kind === "whole-and-subblock") summary.whole += 1;
    if (finding.kind === "subblock" || finding.kind === "whole-and-subblock") {
      summary.subblock += 1;
    }
    for (const file of [finding.fnA.file, finding.fnB.file]) {
      summary.byFile[file] = (summary.byFile[file] ?? 0) + 1;
    }
  }

  return {
    findings: cappedFindings,
    summary,
    diagnostics,
    stats: {
      functionsFound,
      estimatedPairs,
      candidatePairs: candidatePairs.length,
      pairsCompared: candidatePairs.length,
      pairsSkippedByWrapper,
      findingsBeforeCap,
      findingsTruncated,
      pairCountWarning,
      pairLimitAborted,
    },
  };
}
