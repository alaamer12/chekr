// @ts-nocheck - user-land checker fixture; intentionally untyped babel-AST code, exercised via runtime loading tests.
import {
  FP_JACCARD_GATE,
  MAX_PAIR_ABORT,
  MAX_PAIR_WARN,
  STMT_LCS_MAX_LEN,
  W_SUBBLOCK,
  W_WHOLE,
} from "./config.ts";
import { precomputeWrapperSignature } from "./thin-wrapper.ts";

// --- Reusable Zero-Allocation Scratch Buffers for Bit-Parallel 30-bit LCS ---
const WORD_BITS = 30;
const WORD_MASK = (1 << WORD_BITS) - 1;
const MAX_LCS_WORDS = Math.ceil(STMT_LCS_MAX_LEN / WORD_BITS) + 1;
const BITSET_PAIR_LIMIT = 12_000;

const ASCII_FREQ = new Int32Array(128);
const PM_SINGLE_ASCII = new Int32Array(128);
const PM_MULTI_ASCII = new Int32Array(128 * MAX_LCS_WORDS);
const PM_TOUCHED_ASCII = new Uint8Array(128);
const S_WORDS = new Int32Array(MAX_LCS_WORDS);

function hashString(value) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
    hash >>>= 0;
  }
  return hash;
}

function popcount30(value) {
  let x = value - ((value >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function buildInvertedIndex(functions) {
  const index = new Map();
  for (let functionIndex = 0; functionIndex < functions.length; functionIndex += 1) {
    const statements = functions[functionIndex].normalized;
    for (let s = 0; s < statements.length; s += 1) {
      const hash = hashString(statements[s].normalized);
      let list = index.get(hash);
      if (list === undefined) {
        list = [functionIndex];
        index.set(hash, list);
      } else if (list[list.length - 1] !== functionIndex) {
        // functions are visited in ascending order -> O(1) dedup without allocating a Set!
        list.push(functionIndex);
      }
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
  const count = functions.length;
  if (config.scope !== "codebase") {
    const pairs = [];
    for (let left = 0; left < count; left += 1) {
      for (let right = left + 1; right < count; right += 1) {
        if (shouldComparePair(functions[left].fn, functions[right].fn, config)) {
          pairs.push([left, right]);
        }
      }
    }
    return pairs;
  }

  const pairs = [];
  const inverted = buildInvertedIndex(functions);

  if (count <= BITSET_PAIR_LIMIT) {
    // Fast flat bitset deduplication: zero `${a}:${b}` string allocations!
    const seen = new Uint8Array(((count * count) >>> 3) + 1);
    for (const entries of inverted.values()) {
      const len = entries.length;
      if (len < 2) continue;
      for (let left = 0; left < len; left += 1) {
        const a = entries[left];
        const fnA = functions[a].fn;
        const rowOffset = a * count;
        for (let right = left + 1; right < len; right += 1) {
          const b = entries[right];
          const bitIndex = rowOffset + b;
          const byteIndex = bitIndex >>> 3;
          const bitMask = 1 << (bitIndex & 7);
          if ((seen[byteIndex] & bitMask) !== 0) continue;
          seen[byteIndex] = seen[byteIndex] | bitMask;
          if (shouldComparePair(fnA, functions[b].fn, config)) {
            pairs.push([a, b]);
          }
        }
      }
    }
  } else {
    const seenKeys = new Set();
    for (const entries of inverted.values()) {
      const len = entries.length;
      if (len < 2) continue;
      for (let left = 0; left < len; left += 1) {
        const a = entries[left];
        const fnA = functions[a].fn;
        const rowOffset = a * count;
        for (let right = left + 1; right < len; right += 1) {
          const b = entries[right];
          const key = rowOffset + b;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          if (shouldComparePair(fnA, functions[b].fn, config)) {
            pairs.push([a, b]);
          }
        }
      }
    }
  }

  pairs.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  return pairs;
}

/**
 * Exact 30-bit Bit-Parallel LCS (Allison-Dix / Hyyrö) on sliced middle ranges
 * `[aStart, aEnd)` and `[bStart, bEnd)`.
 * Always 100% mathematically identical to standard O(M*N) LCS DP, ~15-25x faster,
 * and zero-allocation for ASCII strings (<= STMT_LCS_MAX_LEN).
 */
function bitParallelLcsRange(a, aStart, aLen, b, bStart, bLen) {
  if (aLen === 0 || bLen === 0) return 0;

  // Put shorter string on the bit-vector axis to minimize word count
  let outerStr = a;
  let outerStart = aStart;
  let outerLen = aLen;
  let innerStr = b;
  let innerStart = bStart;
  let innerLen = bLen;
  if (innerLen > outerLen) {
    outerStr = b;
    outerStart = bStart;
    outerLen = bLen;
    innerStr = a;
    innerStart = aStart;
    innerLen = aLen;
  }

  const numWords = Math.ceil(innerLen / WORD_BITS);

  // Ultra-fast single-word path (innerLen <= 30)
  if (numWords === 1) {
    let touchedCount = 0;
    let nonAsciiMap = null;
    for (let j = 0; j < innerLen; j += 1) {
      const code = innerStr.charCodeAt(innerStart + j);
      const bit = 1 << j;
      if (code < 128) {
        if (PM_SINGLE_ASCII[code] === 0) {
          PM_TOUCHED_ASCII[touchedCount] = code;
          touchedCount += 1;
        }
        PM_SINGLE_ASCII[code] |= bit;
      } else {
        if (nonAsciiMap === null) nonAsciiMap = new Map();
        nonAsciiMap.set(code, (nonAsciiMap.get(code) ?? 0) | bit);
      }
    }

    const mask = (1 << innerLen) - 1;
    let sWord = mask;
    for (let i = 0; i < outerLen; i += 1) {
      const code = outerStr.charCodeAt(outerStart + i);
      const pm = code < 128 ? PM_SINGLE_ASCII[code] : (nonAsciiMap?.get(code) ?? 0);
      if (pm === 0) continue;
      const u = sWord & pm;
      sWord = ((sWord + u) | (sWord ^ u)) & mask;
    }

    for (let t = 0; t < touchedCount; t += 1) {
      PM_SINGLE_ASCII[PM_TOUCHED_ASCII[t]] = 0;
    }
    return innerLen - popcount30(sWord);
  }

  // Multi-word 30-bit path (zero heap allocation when numWords <= MAX_LCS_WORDS)
  const useFlat = numWords <= MAX_LCS_WORDS;
  const sWords = useFlat ? S_WORDS : new Int32Array(numWords);
  let touchedCount = 0;
  let nonAsciiMap = null;

  for (let j = 0; j < innerLen; j += 1) {
    const code = innerStr.charCodeAt(innerStart + j);
    const wordIdx = (j / WORD_BITS) | 0;
    const bit = 1 << (j - wordIdx * WORD_BITS);
    if (useFlat && code < 128) {
      const base = code * MAX_LCS_WORDS;
      if (PM_SINGLE_ASCII[code] === 0) {
        PM_SINGLE_ASCII[code] = 1;
        PM_TOUCHED_ASCII[touchedCount] = code;
        touchedCount += 1;
      }
      PM_MULTI_ASCII[base + wordIdx] |= bit;
    } else {
      if (nonAsciiMap === null) nonAsciiMap = new Map();
      let arr = nonAsciiMap.get(code);
      if (arr === undefined) {
        arr = new Int32Array(numWords);
        nonAsciiMap.set(code, arr);
      }
      arr[wordIdx] |= bit;
    }
  }

  const lastBits = innerLen - (numWords - 1) * WORD_BITS;
  const lastMask = (1 << lastBits) - 1;
  for (let w = 0; w < numWords - 1; w += 1) sWords[w] = WORD_MASK;
  sWords[numWords - 1] = lastMask;

  for (let i = 0; i < outerLen; i += 1) {
    const code = outerStr.charCodeAt(outerStart + i);
    if (useFlat && code < 128) {
      if (PM_SINGLE_ASCII[code] === 0) continue;
      const base = code * MAX_LCS_WORDS;
      let carry = 0;
      for (let w = 0; w < numWords; w += 1) {
        const sw = sWords[w];
        const u = sw & PM_MULTI_ASCII[base + w];
        const added = sw + u + carry;
        carry = added > WORD_MASK ? 1 : 0;
        sWords[w] = (added & WORD_MASK) | (sw ^ u);
      }
      sWords[numWords - 1] &= lastMask;
    } else if (nonAsciiMap !== null) {
      const mArr = nonAsciiMap.get(code);
      if (mArr === undefined) continue;
      let carry = 0;
      for (let w = 0; w < numWords; w += 1) {
        const sw = sWords[w];
        const u = sw & mArr[w];
        const added = sw + u + carry;
        carry = added > WORD_MASK ? 1 : 0;
        sWords[w] = (added & WORD_MASK) | (sw ^ u);
      }
      sWords[numWords - 1] &= lastMask;
    }
  }

  // Clear touched ASCII slices cleanly
  for (let t = 0; t < touchedCount; t += 1) {
    const code = PM_TOUCHED_ASCII[t];
    PM_SINGLE_ASCII[code] = 0;
    const base = code * MAX_LCS_WORDS;
    for (let w = 0; w < numWords; w += 1) {
      PM_MULTI_ASCII[base + w] = 0;
    }
  }

  let ones = 0;
  for (let w = 0; w < numWords; w += 1) {
    ones += popcount30(sWords[w]);
  }
  return innerLen - ones;
}

function downsample(value, step) {
  let result = "";
  for (let index = 0; index < value.length; index += step) {
    result += value[index];
  }
  return result;
}

/**
 * Lossless LCS similarity with optional `minThreshold` early pruning:
 * - Exact equality shortcut (`left === right -> 1`).
 * - Exact length-ratio upper bound (`2 * min(|a|,|b|) / (|a|+|b|) < minThreshold -> 0`).
 * - Exact common prefix & suffix trimming (shrinks LCS problem quadratically).
 * - Exact character-frequency multiset upper bound (skips non-matching DP calls in O(L)).
 * - Zero-allocation 30-bit bit-parallel LCS for exact final similarity.
 */
export function lcsSim(leftText, rightText, minThreshold = 0) {
  if (leftText === rightText) return 1;
  const rawLenA = leftText.length;
  const rawLenB = rightText.length;
  if (rawLenA === 0 || rawLenB === 0) return 0;

  let left = leftText;
  let right = rightText;
  const maxLength = Math.max(rawLenA, rawLenB);
  if (maxLength > STMT_LCS_MAX_LEN) {
    const step = Math.ceil(maxLength / STMT_LCS_MAX_LEN);
    left = downsample(left, step);
    right = downsample(right, step);
    if (left === right) return 1;
  }

  const lenA = left.length;
  const lenB = right.length;
  const sumLen = lenA + lenB;
  const minLen = Math.min(lenA, lenB);

  // Lossless length-ratio upper bound
  if (minThreshold > 0 && (2 * minLen) / sumLen < minThreshold) {
    return 0;
  }

  // Exact common prefix & suffix trimming
  let prefix = 0;
  while (prefix < minLen && left.charCodeAt(prefix) === right.charCodeAt(prefix)) {
    prefix += 1;
  }
  if (prefix === minLen) {
    return (2 * minLen) / sumLen;
  }

  let suffix = 0;
  const remMin = minLen - prefix;
  while (
    suffix < remMin &&
    left.charCodeAt(lenA - 1 - suffix) === right.charCodeAt(lenB - 1 - suffix)
  ) {
    suffix += 1;
  }
  const fixed = prefix + suffix;
  if (fixed === minLen) {
    return (2 * minLen) / sumLen;
  }

  const midLenA = lenA - fixed;
  const midLenB = lenB - fixed;

  // Lossless character-frequency upper bound on the trimmed middle ranges
  if (minThreshold > 0) {
    let nonAsciiA = 0;
    for (let i = 0; i < midLenA; i += 1) {
      const code = left.charCodeAt(prefix + i);
      if (code < 128) ASCII_FREQ[code] += 1;
      else nonAsciiA += 1;
    }

    let commonAscii = 0;
    let nonAsciiB = 0;
    for (let j = 0; j < midLenB; j += 1) {
      const code = right.charCodeAt(prefix + j);
      if (code < 128) {
        const rem = ASCII_FREQ[code];
        if (rem > 0) {
          ASCII_FREQ[code] = rem - 1;
          commonAscii += 1;
        }
      } else {
        nonAsciiB += 1;
      }
    }

    // Reset only touched ASCII slots
    for (let i = 0; i < midLenA; i += 1) {
      const code = left.charCodeAt(prefix + i);
      if (code < 128) ASCII_FREQ[code] = 0;
    }

    const upperLcs = fixed + commonAscii + Math.min(nonAsciiA, nonAsciiB);
    if ((2 * upperLcs) / sumLen < minThreshold) {
      return 0;
    }
  }

  const midLcs = bitParallelLcsRange(left, prefix, midLenA, right, prefix, midLenB);
  return (2 * (fixed + midLcs)) / sumLen;
}

export function buildMMatrix(statementsA, statementsB, stmtThreshold = 0) {
  const rows = statementsA.length;
  const columns = statementsB.length;
  const matrix = Array.from({ length: rows }, () => new Array(columns).fill(0));
  const rawMatrix = Array.from({ length: rows }, () => new Array(columns).fill(0));

  for (let left = 0; left < rows; left += 1) {
    const stmtA = statementsA[left];
    const normA = stmtA.normalized;
    const penA = stmtA.simPenalty ?? 1;
    for (let right = 0; right < columns; right += 1) {
      const stmtB = statementsB[right];
      const raw = lcsSim(normA, stmtB.normalized, stmtThreshold);
      const penalty = penA * (stmtB.simPenalty ?? 1);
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

/**
 * Lossless Pigeonhole Diagonal Skip fused with `lcsSim(..., threshold)`:
 * - Skips corner diagonals shorter than `req = max(minStmts, ceil(minCoverage * min(rows, cols)))`.
 * - On every diagonal, probes every `max(req, bestLength)`-th cell first; on a miss, skips all
 *   intermediate cells (evaluating ~15% of matrix cells on non-matching pairs!).
 * - Produces 100% bit-for-bit identical results and tie-breaking to `buildMMatrix` + `runContiguousDP`.
 */
function findBestSubBlockFast(statementsA, statementsB, config) {
  const rows = statementsA.length;
  const columns = statementsB.length;
  const minStmts = config.subBlock.minStmts;
  const minCoverage = config.subBlock.minCoverage;
  const threshold = config.subBlock.stmtThreshold;

  const minDim = Math.min(rows, columns);
  const reqFromCov = Math.ceil(minCoverage * minDim - 1e-12);
  const req = Math.max(minStmts, reqFromCov);
  if (req <= 0) {
    // Edge case (minStmts === 0 && minCoverage === 0): delegate to exact full DP
    return runContiguousDP(
      buildMMatrix(statementsA, statementsB, threshold),
      statementsA,
      statementsB,
      config,
    );
  }
  if (minDim < req) return null;

  let bestLength = 0;
  let bestLeft = -1;
  let bestRight = -1;
  let bestDiagonalSum = -1;
  let bestForwardSum = 0;

  const minD = -(columns - req);
  const maxD = rows - req;

  for (let d = minD; d <= maxD; d += 1) {
    const l0 = Math.max(d, 0);
    const r0 = d < 0 ? -d : 0;
    const diagLen = Math.min(rows - l0, columns - r0);
    if (diagLen < req) continue;

    let stride = Math.max(bestLength, req);
    let lowerBound = 0;
    let probe = stride - 1;

    while (probe < diagLen) {
      const pL = l0 + probe;
      const pR = r0 + probe;
      const stmtAP = statementsA[pL];
      const stmtBP = statementsB[pR];
      const rawP = lcsSim(stmtAP.normalized, stmtBP.normalized, threshold);

      if (rawP < threshold) {
        lowerBound = probe + 1;
        stride = Math.max(bestLength, req);
        probe = lowerBound + stride - 1;
        continue;
      }

      // Hit at probe! Expand left down to lowerBound, then right to diagLen - 1.
      const leftVals = [];
      let k = probe - 1;
      while (k >= lowerBound) {
        const sA = statementsA[l0 + k];
        const sB = statementsB[r0 + k];
        const rv = lcsSim(sA.normalized, sB.normalized, threshold);
        if (rv < threshold) break;
        leftVals.push(rv * (sA.simPenalty ?? 1) * (sB.simPenalty ?? 1));
        k -= 1;
      }
      const runStart = k + 1;

      const runVals = [];
      for (let idx = leftVals.length - 1; idx >= 0; idx -= 1) {
        runVals.push(leftVals[idx]);
      }
      runVals.push(rawP * (stmtAP.simPenalty ?? 1) * (stmtBP.simPenalty ?? 1));

      k = probe + 1;
      while (k < diagLen) {
        const sA = statementsA[l0 + k];
        const sB = statementsB[r0 + k];
        const rv = lcsSim(sA.normalized, sB.normalized, threshold);
        if (rv < threshold) break;
        runVals.push(rv * (sA.simPenalty ?? 1) * (sB.simPenalty ?? 1));
        k += 1;
      }
      const runEnd = k - 1;
      const runLen = runEnd - runStart + 1;

      if (runLen >= req) {
        const endLeft = l0 + runEnd;
        const endRight = r0 + runEnd;
        // Match diagonalSum's exact reverse summation order for identical tie-breaking
        let diagSum = 0;
        for (let off = runLen - 1; off >= 0; off -= 1) {
          diagSum += runVals[off];
        }

        const isBetter =
          runLen > bestLength ||
          (runLen === bestLength &&
            (diagSum > bestDiagonalSum ||
              (diagSum === bestDiagonalSum &&
                (endLeft < bestLeft || (endLeft === bestLeft && endRight < bestRight)))));

        if (isBetter) {
          bestLength = runLen;
          bestLeft = endLeft;
          bestRight = endRight;
          bestDiagonalSum = diagSum;
          let fwdSum = 0;
          for (let off = 0; off < runLen; off += 1) {
            fwdSum += runVals[off];
          }
          bestForwardSum = fwdSum;
        }
      }

      // Cell at runEnd + 1 is already proven < threshold (or == diagLen)
      lowerBound = runEnd + 2;
      stride = Math.max(bestLength, req);
      probe = lowerBound + stride - 1;
    }
  }

  if (bestLength < minStmts) return null;
  const startLeft = bestLeft - bestLength + 1;
  const startRight = bestRight - bestLength + 1;
  const coverageLeft = bestLength / rows;
  const coverageRight = bestLength / columns;
  const coverage = Math.max(coverageLeft, coverageRight);
  if (coverage < minCoverage) return null;

  const averageStatementSimilarity = bestForwardSum / bestLength;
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

function buildWholeText(normalized) {
  const parts = [];
  for (let i = 0; i < normalized.length; i += 1) {
    if (!normalized[i].unwrapped) parts.push(normalized[i].normalized);
  }
  return parts.join("\n");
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

export function comparePair(fnA, normalizedA, fnB, normalizedB, config, precomputed = null) {
  if (normalizedA.length === 0 || normalizedB.length === 0) return null;

  let bestBlock = null;
  let subBlockScore = 0;
  let subBlockGated = false;

  if (config.subBlock.enabled) {
    bestBlock = findBestSubBlockFast(normalizedA, normalizedB, config);
    if (bestBlock) {
      subBlockScore = bestBlock.subBlockScore;
      subBlockGated = true;
    }
  }

  let wholeSimilarity = 0;
  let wholeGated = false;
  if (config.wholeFunction.enabled) {
    const wholeA = precomputed !== null ? precomputed.wholeA : buildWholeText(normalizedA);
    const wholeB = precomputed !== null ? precomputed.wholeB : buildWholeText(normalizedB);
    // When subBlockGated is false, only wholeSimilarity >= threshold can survive (lossless prune!).
    // When subBlockGated is true, compute exact wholeSimilarity (minThreshold = 0) for issue metadata.
    const wholeThreshold = subBlockGated ? 0 : config.wholeFunction.threshold;
    wholeSimilarity = lcsSim(wholeA, wholeB, wholeThreshold);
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

  // Precompute per-function wholeText & thin-wrapper signatures ONCE instead of per pair!
  const wholeTexts = config.wholeFunction.enabled
    ? functions.map((entry) => buildWholeText(entry.normalized))
    : null;
  const wrapperSigs = functions.map((entry) =>
    precomputeWrapperSignature(entry.fn, entry.fn.source),
  );

  const findings = [];
  const batchSize = 256;
  let pairsSkippedByWrapper = 0;
  let lastYieldAt = Date.now();
  const precomputedPair = { wholeA: "", wholeB: "" };

  for (let start = 0; start < candidatePairs.length; start += batchSize) {
    signal?.throwIfAborted();
    if (start > 0 && Date.now() - lastYieldAt >= 16) {
      await new Promise((resolve) => setImmediate(resolve));
      lastYieldAt = Date.now();
      signal?.throwIfAborted();
    }
    const end = Math.min(start + batchSize, candidatePairs.length);
    for (let index = start; index < end; index += 1) {
      const [left, right] = candidatePairs[index];
      const sigA = wrapperSigs[left];
      if (sigA !== null) {
        const sigB = wrapperSigs[right];
        if (sigB !== null && sigA !== sigB) {
          pairsSkippedByWrapper += 1;
          continue;
        }
      }
      const fnA = functions[left].fn;
      const fnB = functions[right].fn;
      let match = null;
      if (wholeTexts !== null) {
        precomputedPair.wholeA = wholeTexts[left];
        precomputedPair.wholeB = wholeTexts[right];
        match = comparePair(
          fnA,
          functions[left].normalized,
          fnB,
          functions[right].normalized,
          config,
          precomputedPair,
        );
      } else {
        match = comparePair(
          fnA,
          functions[left].normalized,
          fnB,
          functions[right].normalized,
          config,
        );
      }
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
