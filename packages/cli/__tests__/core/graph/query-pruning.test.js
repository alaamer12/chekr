import { describe, expect, it, vi } from "vitest";
import { createQueryContext } from "../../../src/lib/core/graph/query.js";

/**
 * Minimal stand-in for a GraphEngine.
 * @param {{ available?: boolean, rows?: any[], throws?: boolean }} [options]
 */
function fakeEngine({ available = true, rows = [], throws = false } = {}) {
  return {
    isAvailable: () => available,
    query: vi.fn(async () => {
      if (throws) throw new Error("[CGC] Query failed: corrupt index");
      return rows;
    }),
  };
}

describe("getRelatedFileSets", () => {
  it("builds symmetric related sets from a single query", async () => {
    const engine = fakeEngine({
      rows: [
        { fileA: "a.js", fileB: "b.js" },
        { fileA: "b.js", fileB: "c.js" },
      ],
    });
    const graph = createQueryContext(engine);

    const related = await graph.getRelatedFileSets(["a.js", "b.js", "c.js"]);

    expect(engine.query).toHaveBeenCalledTimes(1);
    expect([...related.get("a.js")]).toEqual(["b.js"]);
    expect([...related.get("b.js")].sort()).toEqual(["a.js", "c.js"]);
    expect([...related.get("c.js")]).toEqual(["b.js"]);
  });

  it("issues one query regardless of input size", async () => {
    const engine = fakeEngine();
    const graph = createQueryContext(engine);

    const paths = Array.from({ length: 50 }, (_, i) => `src/f${i}.js`);
    const related = await graph.getRelatedFileSets(paths);

    expect(engine.query).toHaveBeenCalledTimes(1);
    expect(related.size).toBe(50);
    expect(related.get("src/f0.js").size).toBe(0);
  });

  it("gives every requested path an entry, deduplicating the input", async () => {
    const engine = fakeEngine();
    const graph = createQueryContext(engine);

    const related = await graph.getRelatedFileSets(["a.js", "a.js", "b.js"]);

    expect([...related.keys()]).toEqual(["a.js", "b.js"]);
  });

  it("returns an empty map for empty input without querying", async () => {
    const engine = fakeEngine();
    const graph = createQueryContext(engine);

    expect((await graph.getRelatedFileSets([])).size).toBe(0);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("returns an empty map when the engine is unavailable", async () => {
    const engine = fakeEngine({ available: false });
    const graph = createQueryContext(engine);

    expect((await graph.getRelatedFileSets(["a.js"])).size).toBe(0);
    expect(engine.query).not.toHaveBeenCalled();
  });

  it("swallows a throwing engine instead of rejecting into the check", async () => {
    const graph = createQueryContext(fakeEngine({ throws: true }));

    await expect(graph.getRelatedFileSets(["a.js", "b.js"])).resolves.toEqual(new Map());
  });

  it("clamps the depth into the supported 1..5 range", async () => {
    const engine = fakeEngine();
    const graph = createQueryContext(engine);

    await graph.getRelatedFileSets(["a.js"], 99);
    expect(engine.query.mock.calls[0][0]).toContain("IMPORTS*1..5");

    await graph.getRelatedFileSets(["a.js"], 0);
    expect(engine.query.mock.calls[1][0]).toContain("IMPORTS*1..1");
  });

  it("escapes quotes and backslashes in paths", async () => {
    const engine = fakeEngine();
    const graph = createQueryContext(engine);

    await graph.getRelatedFileSets(["it's\\odd.js"]);

    expect(engine.query.mock.calls[0][0]).toContain("'it\\'s\\\\odd.js'");
  });
});

describe("getIndexedFiles", () => {
  it("returns every File path in the index", async () => {
    const engine = fakeEngine({ rows: [{ path: "a.js" }, { path: "b.js" }] });
    const graph = createQueryContext(engine);

    expect(await graph.getIndexedFiles()).toEqual(new Set(["a.js", "b.js"]));
  });

  it("returns an empty set when unavailable or when the query throws", async () => {
    expect(await createQueryContext(fakeEngine({ available: false })).getIndexedFiles()).toEqual(
      new Set(),
    );
    expect(await createQueryContext(fakeEngine({ throws: true })).getIndexedFiles()).toEqual(
      new Set(),
    );
  });
});
