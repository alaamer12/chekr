import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildStatusFingerprint } from "../src/lib/core/git/diff-cache.js";
import { runStep } from "../src/lib/core/runner.js";
import { createMeshOptimizer } from "../src/lib/utils/mesh-optimizer.js";

const scanner = await import("../src/lib/core/scanner.js");
const diffCache = await import("../src/lib/core/git/diff-cache.js");

const scannerSpy = vi.spyOn(scanner, "scanFiles");
const loadSpy = vi.spyOn(diffCache, "loadStepCache");
const findCommitSpy = vi.spyOn(diffCache, "findStepCacheByCommit");
const findRecentSpy = vi.spyOn(diffCache, "findMostRecentStepCache");
const saveSpy = vi.spyOn(diffCache, "saveStepCache");

let _mockCachePayload = {
  meta: { head: "deadbeef", branch: "main" },
  files: {
    "src/clean.js": "hash-clean",
    "src/with-todo.js": "hash-todo",
    ".mesh-test-tmp/c.js": "hash-c",
  },
  violations: [],
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, "../__fixtures__/minimal");
const TEMP_DIR = path.join(FIXTURE, ".mesh-test-tmp");
const MODIFIED_FILE = ".mesh-test-tmp/c.js";
const FILES = ["src/clean.js", "src/with-todo.js", MODIFIED_FILE];

const gitContext = {
  branch: "main",
  head: "deadbeef",
  status: "",
  statusFingerprint: buildStatusFingerprint({ head: "deadbeef", status: "" }),
};

/** @param {Record<string, unknown>} [overrides] */
function baseGlobalConfig(overrides = {}) {
  return {
    cwd: FIXTURE,
    cache: true,
    cacheDir: ".chekr-cache",
    parallel: false,
    concurrency: 1,
    ...overrides,
  };
}

/**
 * @param {import("../src/lib/core/loader.js").LoadedCheck["repoFn"]} repoFn
 * @param {Record<string, unknown>} [config]
 * @returns {import("../src/lib/core/loader.js").LoadedCheck}
 */
function meshCheck(repoFn, config = {}) {
  return {
    id: "check_mesh_mock",
    filename: "check_mesh_mock.js",
    fn: async () => [],
    repoFn,
    config: { id: "check_mesh_mock", optimize: true, ...config },
  };
}

/** @param {Record<string, string>} files */
function stepCachePayload(files, violations = []) {
  return {
    meta: { head: gitContext.head, branch: "main" },
    files,
    violations,
  };
}

beforeAll(async () => {
  await mkdir(TEMP_DIR, { recursive: true });
  await writeFile(path.join(TEMP_DIR, "c.js"), "export const c = 1;\n");

  const cacheDir = path.join(FIXTURE, ".chekr-cache", gitContext.head, "steps");
  await mkdir(cacheDir, { recursive: true });
});

afterAll(async () => {
  await rm(TEMP_DIR, { recursive: true, force: true });
  scannerSpy.mockRestore();
  loadSpy.mockRestore();
  findCommitSpy.mockRestore();
  findRecentSpy.mockRestore();
  saveSpy.mockRestore();
});

afterEach(() => {
  // Bun doesn't have clearAllMocks globally on vi, but we can clear individual mocks if needed
  // or use jest.clearAllMocks() if it's available in the environment,
  // but better to be explicit or rely on mock.module being fresh if possible.
});

beforeEach(() => {
  scannerSpy.mockResolvedValue(FILES);
  loadSpy.mockResolvedValue(
    stepCachePayload(
      {
        "src/clean.js": "hash-clean",
        "src/with-todo.js": "hash-todo",
        [MODIFIED_FILE]: "hash-c",
      },
      [{ file: "src/clean.js", message: "dup", rule: "no-dup", _files: ["src/clean.js"] }],
    ),
  );
});

describe("mesh optimization via runStep", () => {
  it("skips clean pairs with createMeshOptimizer when optimize is on", async () => {
    const logger = {
      warn: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
    };

    const check = meshCheck((_scanPath, files, _onProgress, context) => {
      const mesh = createMeshOptimizer(context);
      for (let i = 0; i < files.length; i++) {
        for (let j = i + 1; j < files.length; j++) {
          mesh.skipPair(files[i], files[j]);
        }
      }
      return mesh.complete([]);
    });

    const result = await runStep({
      check,
      globalConfig: baseGlobalConfig({ logger }),
      gitContext,
      modifiedPaths: new Set([MODIFIED_FILE]),
    });

    expect(result.cacheInfo.optimize).toBe(true);
    expect(result.cacheInfo.meshSkippedPairs).toBeGreaterThan(0);
    expect(
      logger.warn.mock.calls.some((call) =>
        String(call[0]).includes("createMeshOptimizer() was not used"),
      ),
    ).toBe(false);
  });

  it("warns when optimize is on but createMeshOptimizer was not used", async () => {
    const logger = {
      warn: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
    };

    const check = meshCheck(() => [{ message: "plain violation" }]);

    await runStep({
      check,
      globalConfig: baseGlobalConfig({ cache: false, logger }),
      gitContext: null,
    });

    expect(
      logger.warn.mock.calls.some((call) =>
        String(call[0]).includes("createMeshOptimizer() was not used"),
      ),
    ).toBe(true);
  });

  it("restores cached pair violations via mesh.complete when files are unmodified", async () => {
    _mockCachePayload = stepCachePayload(
      {
        "src/clean.js": "hash-clean",
        "src/with-todo.js": "hash-todo",
        [MODIFIED_FILE]: "hash-c",
      },
      [{ message: "dup", _files: ["src/clean.js", "src/with-todo.js"] }],
    );

    const check = meshCheck((_scanPath, _files, _onProgress, context) => {
      const mesh = createMeshOptimizer(context);
      return mesh.complete([{ message: "fresh", file: MODIFIED_FILE }]);
    });

    const result = await runStep({
      check,
      globalConfig: baseGlobalConfig(),
      gitContext,
      modifiedPaths: new Set([MODIFIED_FILE]),
    });

    expect(result.cacheInfo.optimize).toBe(true);
    expect(result.violations.some((v) => v.message === "dup")).toBe(true);
    expect(result.violations.some((v) => v.message === "fresh")).toBe(true);
    expect(result.violations.filter((v) => v.message === "dup").length).toBeGreaterThanOrEqual(1);
  });
});
