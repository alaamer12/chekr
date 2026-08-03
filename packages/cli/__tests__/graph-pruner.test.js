import { describe, expect, it, vi } from "vitest";
import { createGraphPruner } from "../src/lib/utils/graph-pruner.js";
import { createMeshOptimizer } from "../src/lib/utils/mesh-optimizer.js";

/**
 * Graph stub whose relatedness map is described as an adjacency list.
 * @param {Record<string, string[]>} adjacency
 * @param {{ indexed?: string[], available?: boolean, throws?: boolean }} [options]
 */
function fakeGraph(adjacency, { indexed, available = true, throws = false } = {}) {
  const paths = indexed ?? Object.keys(adjacency);
  return {
    isAvailable: () => available,
    getIndexedFiles: vi.fn(async () => {
      if (throws) throw new Error("corrupt index");
      return new Set(paths);
    }),
    getRelatedFileSets: vi.fn(async (requested) => {
      const map = new Map();
      for (const path of requested) map.set(path, new Set(adjacency[path] ?? []));
      return map;
    }),
  };
}

const FILES = ["a.js", "b.js", "c.js"];

describe("createGraphPruner", () => {
  it("prunes pairs the graph proves unrelated and keeps related ones", async () => {
    const pruner = await createGraphPruner(
      { graph: fakeGraph({ "a.js": ["b.js"], "b.js": ["a.js"], "c.js": [] }) },
      FILES,
    );

    expect(pruner.active).toBe(true);
    expect(pruner.skipPair("a.js", "b.js")).toBe(false);
    expect(pruner.skipPair("a.js", "c.js")).toBe(true);
    expect(pruner.skipPair("b.js", "c.js")).toBe(true);
    expect(pruner.prunedPairs).toBe(2);
  });

  it("never prunes a pair when either file is absent from the index", async () => {
    const pruner = await createGraphPruner(
      {
        graph: fakeGraph({ "a.js": ["b.js"], "b.js": ["a.js"] }, { indexed: ["a.js", "b.js"] }),
      },
      [...FILES, "untracked.js"],
    );

    expect(pruner.skipPair("a.js", "untracked.js")).toBe(false);
    expect(pruner.skipPair("untracked.js", "c.js")).toBe(false);
    expect(pruner.prunedPairs).toBe(0);
  });

  it("resolves all graph IO up front — one call per query, none per pair", async () => {
    const graph = fakeGraph({ "a.js": ["b.js"], "b.js": ["a.js"], "c.js": [] });
    const pruner = await createGraphPruner({ graph }, FILES);

    pruner.skipPair("a.js", "c.js");
    pruner.skipPair("b.js", "c.js");

    expect(graph.getIndexedFiles).toHaveBeenCalledTimes(1);
    expect(graph.getRelatedFileSets).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no context", null, FILES],
    ["no graph", {}, FILES],
    ["fewer than two files", { graph: fakeGraph({ "a.js": [] }) }, ["a.js"]],
    ["unavailable engine", { graph: fakeGraph({ "a.js": [] }, { available: false }) }, FILES],
    ["empty index", { graph: fakeGraph({}, { indexed: [] }) }, FILES],
    ["throwing query", { graph: fakeGraph({}, { throws: true }) }, FILES],
    ["edgeless index", { graph: fakeGraph({ "a.js": [], "b.js": [] }) }, FILES],
  ])("stays inert with %s", async (_label, context, files) => {
    const pruner = await createGraphPruner(context, files);

    expect(pruner.active).toBe(false);
    expect(pruner.skipPair("a.js", "b.js")).toBe(false);
    expect(pruner.prunedPairs).toBe(0);
  });

  it("does not leak counters between pruners", async () => {
    const adjacency = { "a.js": ["b.js"], "b.js": ["a.js"], "c.js": [] };
    const first = await createGraphPruner({ graph: fakeGraph(adjacency) }, FILES);
    first.skipPair("a.js", "c.js");

    const second = await createGraphPruner({ graph: fakeGraph(adjacency) }, FILES);

    expect(first.prunedPairs).toBe(1);
    expect(second.prunedPairs).toBe(0);
  });
});

describe("graph pruner composed with the mesh optimizer", () => {
  const meshContext = {
    optimize: true,
    unmodifiedFiles: new Set(["a.js", "b.js"]),
    cachedViolations: [{ message: "cached dup", _files: ["a.js", "b.js"] }],
  };

  it("keeps mesh accounting and cached-violation restoration intact", async () => {
    const mesh = createMeshOptimizer(meshContext);
    const pruner = await createGraphPruner(
      { graph: fakeGraph({ "a.js": ["b.js"], "b.js": ["a.js"], "c.js": [] }) },
      FILES,
    );

    let compared = 0;
    for (const [x, y] of [
      ["a.js", "b.js"],
      ["a.js", "c.js"],
      ["b.js", "c.js"],
    ]) {
      if (mesh.skipPair(x, y)) continue;
      if (pruner.skipPair(x, y)) continue;
      compared++;
    }

    const result = mesh.complete([{ message: "fresh dup", _files: ["a.js", "c.js"] }]);

    // a↔b was skipped by mesh (both clean) — so it is still counted by mesh,
    // not hidden by the pruner. The two c.js pairs are graph-unrelated.
    expect(result.meshSkippedPairs).toBe(1);
    expect(pruner.prunedPairs).toBe(2);
    expect(compared).toBe(0);
    expect(result.violations.map((v) => v.message)).toEqual(["cached dup", "fresh dup"]);
  });

  it("counts a pair once when both mesh and the pruner would skip it", async () => {
    const mesh = createMeshOptimizer(meshContext);
    const pruner = await createGraphPruner(
      { graph: fakeGraph({ "a.js": [], "b.js": [], "c.js": ["a.js"] }) },
      FILES,
    );

    // a↔b is both mesh-clean and graph-unrelated; mesh is asked first.
    expect(mesh.skipPair("a.js", "b.js")).toBe(true);
    expect(pruner.prunedPairs).toBe(0);
    expect(mesh.complete([]).meshSkippedPairs).toBe(1);
  });
});
