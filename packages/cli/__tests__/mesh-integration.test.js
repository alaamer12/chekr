import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildStatusFingerprint, contentHash } from "../src/lib/core/git/diff-cache.js";
import { runStep } from "../src/lib/core/runner.js";
import { createGraphPruner } from "../src/lib/utils/graph-pruner.js";
import { createMeshOptimizer } from "../src/lib/utils/mesh-optimizer.js";

const scanner = await import("../src/lib/core/scanner.js");
const diffCache = await import("../src/lib/core/git/diff-cache.js");

const scannerSpy = vi.spyOn(scanner, "scanFiles");
const loadSpy = vi.spyOn(diffCache, "loadStepCache");
const findCommitSpy = vi.spyOn(diffCache, "findStepCacheByCommit");
const findRecentSpy = vi.spyOn(diffCache, "findMostRecentStepCache");
const saveSpy = vi.spyOn(diffCache, "saveStepCache");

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

/**
 * Real content hashes for the cached files.
 *
 * `partitionFilesByCache` compares the cached hash against the file's live
 * content, so placeholder strings would mark every file as modified and leave
 * `unmodifiedFiles` empty — mesh would then have nothing to skip or restore.
 * @returns {Promise<Record<string, string>>}
 */
async function realCachedHashes() {
  /** @type {Record<string, string>} */
  const hashes = {};
  for (const file of FILES) {
    hashes[file] = contentHash(await readFile(path.join(FIXTURE, file), "utf8"));
  }
  return hashes;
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

beforeEach(async () => {
  scannerSpy.mockResolvedValue(FILES);
  findCommitSpy.mockResolvedValue(
    stepCachePayload(await realCachedHashes(), [
      { file: "src/clean.js", message: "dup", rule: "no-dup", _files: ["src/clean.js"] },
    ]),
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
    findCommitSpy.mockResolvedValue(
      stepCachePayload(await realCachedHashes(), [
        { message: "dup", _files: ["src/clean.js", "src/with-todo.js"] },
      ]),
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
    expect(result.violations.filter((v) => v.message === "dup").length).toBe(1);
  });

  it("composes the graph pruner with mesh without losing cached violations", async () => {
    findCommitSpy.mockResolvedValue(
      stepCachePayload(await realCachedHashes(), [
        { message: "dup", _files: ["src/clean.js", "src/with-todo.js"] },
      ]),
    );

    // Graph stub: the modified file is related to src/clean.js only. So the
    // clean↔clean pair is skipped by mesh, with-todo↔modified is pruned by the
    // graph, and clean↔modified is the single pair that must still be compared.
    const related = {
      "src/clean.js": [MODIFIED_FILE],
      "src/with-todo.js": [],
      [MODIFIED_FILE]: ["src/clean.js"],
    };
    const graph = {
      isAvailable: () => true,
      getIndexedFiles: async () => new Set(FILES),
      getRelatedFileSets: async (paths) =>
        new Map(paths.map((p) => [p, new Set(related[p] ?? [])])),
    };

    let graphPruned = 0;
    let comparisons = 0;

    const check = meshCheck(async (_scanPath, files, _onProgress, context) => {
      const mesh = createMeshOptimizer(context);
      const pruner = await createGraphPruner(context, files);
      expect(context.graph).toBe(graph);
      expect(pruner.active).toBe(true);

      for (let i = 0; i < files.length; i++) {
        for (let j = i + 1; j < files.length; j++) {
          if (mesh.skipPair(files[i], files[j])) continue;
          if (pruner.skipPair(files[i], files[j])) {
            graphPruned++;
            continue;
          }
          comparisons++;
        }
      }

      return { ...mesh.complete([{ message: "fresh", file: MODIFIED_FILE }]), graphPruned };
    });

    const result = await runStep({
      check,
      globalConfig: baseGlobalConfig({ _graphQueryContext: graph }),
      gitContext,
      modifiedPaths: new Set([MODIFIED_FILE]),
    });

    expect(result.cacheInfo.meshSkippedPairs).toBeGreaterThan(0);
    expect(graphPruned).toBeGreaterThan(0);
    expect(comparisons).toBe(1);
    expect(result.violations.filter((v) => v.message === "dup").length).toBe(1);
    expect(result.violations.some((v) => v.message === "fresh")).toBe(true);
  });
});
