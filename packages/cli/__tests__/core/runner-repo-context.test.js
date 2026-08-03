import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { runStep } from "../../src/lib/core/runner.js";

const scanner = await import("../../src/lib/core/scanner.js");
const scannerSpy = vi.spyOn(scanner, "scanFiles");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, "../../__fixtures__/minimal");
const FILES = ["src/clean.js"];

/** Stand-in for the object `createQueryContext()` returns. */
const fakeGraph = { isAvailable: () => true, marker: "graph-under-test" };

/** @param {Record<string, unknown>} [overrides] */
function baseGlobalConfig(overrides = {}) {
  return {
    cwd: FIXTURE,
    cache: false,
    parallel: false,
    concurrency: 1,
    ...overrides,
  };
}

/**
 * A check that records the context object handed to each of its two entry
 * points, so repo-level and per-file contexts can be compared directly.
 * @param {{ repo: unknown[], file: unknown[] }} seen
 */
function contextCapturingCheck(seen) {
  return {
    id: "check_context_probe",
    filename: "check_context_probe.js",
    fn: (_source, _filePath, context) => {
      seen.file.push(context);
      return [];
    },
    repoFn: (_scanPath, _files, _onProgress, context) => {
      seen.repo.push(context);
      return [];
    },
    config: { id: "check_context_probe" },
  };
}

/** @param {Record<string, unknown>} globalConfig */
async function runProbe(globalConfig) {
  const seen = { repo: [], file: [] };
  await runStep({
    check: contextCapturingCheck(seen),
    globalConfig,
    gitContext: null,
  });
  return seen;
}

beforeEach(() => {
  scannerSpy.mockResolvedValue(FILES);
});

afterAll(() => {
  scannerSpy.mockRestore();
});

describe("repo-level check context", () => {
  it("exposes the graph query context to repoFn when CGC is active", async () => {
    const seen = await runProbe(baseGlobalConfig({ _graphQueryContext: fakeGraph }));

    expect(seen.repo).toHaveLength(1);
    expect(seen.repo[0].graph).toBe(fakeGraph);
  });

  it("exposes graph: null to repoFn when CGC is disabled", async () => {
    const seen = await runProbe(baseGlobalConfig());

    expect(seen.repo).toHaveLength(1);
    expect(seen.repo[0].graph).toBeNull();
  });

  it("hands the same graph value to the repo-level and per-file contexts", async () => {
    const seen = await runProbe(baseGlobalConfig({ _graphQueryContext: fakeGraph }));

    expect(seen.file.length).toBeGreaterThan(0);
    expect(seen.repo[0].graph).toBe(seen.file[0].graph);
  });

  it("keeps the mesh fields the repo context already provided", async () => {
    const seen = await runProbe(baseGlobalConfig({ _graphQueryContext: fakeGraph }));

    expect(seen.repo[0].unmodifiedFiles).toBeInstanceOf(Set);
    expect(Array.isArray(seen.repo[0].cachedViolations)).toBe(true);
    expect(typeof seen.repo[0].report).toBe("function");
    expect(seen.repo[0].checkId).toBe("check_context_probe");
  });
});
