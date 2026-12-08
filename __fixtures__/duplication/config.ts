// @ts-nocheck - user-land checker fixture; intentionally untyped babel-AST code, exercised via runtime loading tests.
export const W_SUBBLOCK = 0.7;
export const W_WHOLE = 0.3;

export const STMT_SIM_THRESHOLD = 0.8;
export const STMT_LCS_MAX_LEN = 600;

export const SUBBLOCK_MIN_STMTS = 3;
export const SUBBLOCK_MIN_COV = 0.3;

export const WHOLE_SIM_THRESHOLD = 0.7;

export const REPORT_THRESHOLD = 0.6;
export const ADAPTER_REPORT_THRESHOLD = 0.85;

export const FP_NGRAM_SIZE = 3;
export const FP_HASH_COUNT = 128;
export const FP_BAND_SIZE = 4;
export const FP_JACCARD_GATE = 0.25;

export const MAX_BODY_STMTS = 200;
export const MAX_PAIR_WARN = 100_000;
export const MAX_PAIR_ABORT = 5_000_000;

export function defaultConfig(overrides = {}) {
  return {
    include: {
      kinds: [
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
      ],
      modifiers: [],
      nested: true,
      minBodyStmts: 3,
      maxBodyStmts: MAX_BODY_STMTS,
      namePatterns: [],
      filePatterns: ["**/*.{js,ts,jsx,tsx,mjs,cjs}"],
      ...overrides.include,
    },
    exclude: {
      namePatterns: [],
      filePatterns: [],
      testFiles: false,
      generatedFiles: true,
      ...overrides.exclude,
    },
    scope: overrides.scope ?? "file",
    crossClass: overrides.crossClass ?? true,
    crossFile: overrides.crossFile ?? true,
    crossParent: overrides.crossParent ?? true,
    subBlock: {
      enabled: true,
      minStmts: SUBBLOCK_MIN_STMTS,
      minCoverage: SUBBLOCK_MIN_COV,
      stmtThreshold: STMT_SIM_THRESHOLD,
      ...overrides.subBlock,
    },
    wholeFunction: {
      enabled: true,
      threshold: WHOLE_SIM_THRESHOLD,
      ...overrides.wholeFunction,
    },
    normalize: {
      variableNames: true,
      paramNames: true,
      stringLiterals: true,
      numericLiterals: false,
      typeAnnotations: true,
      comments: true,
      optionalChaining: false,
      semicolons: true,
      ...overrides.normalize,
    },
    report: {
      threshold: REPORT_THRESHOLD,
      maxFindings: 500,
      includeWhole: true,
      includeSubBlock: true,
      groupByFile: false,
      ...overrides.report,
    },
    parser: {
      primary: "estree",
      fallback: "state-machine",
      jsxEnabled: true,
      tsEnabled: true,
      ...overrides.parser,
    },
  };
}

export function checkerConfig(overrides = {}) {
  const config = defaultConfig(overrides);
  config.scope = overrides.scope ?? "codebase";
  config.report.threshold = overrides.report?.threshold ?? ADAPTER_REPORT_THRESHOLD;
  return config;
}
