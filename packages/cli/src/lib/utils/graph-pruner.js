/**
 * @typedef {object} GraphPruner
 * @property {(fileA: string, fileB: string) => boolean} skipPair
 * @property {number} prunedPairs
 * @property {boolean} active
 */

/**
 * @typedef {object} GraphPrunerContext
 * @property {import("../core/graph/query.js").GraphQueryContext | null} [graph]
 */

/** Import hops within which two files count as related. 2 also catches siblings sharing a dependency. */
export const GRAPH_PRUNE_DEPTH = 2;

/** @type {GraphPruner} */
const INERT_PRUNER = { skipPair: () => false, prunedPairs: 0, active: false };

/**
 * Pair pruning for O(N²) repo checks, backed by Code Graph Context.
 *
 * Advisory and fail-open by design: no graph, an unavailable engine, an empty or
 * edgeless index, or a throwing query all yield an inert pruner, so the check
 * behaves exactly as it does without CGC. All graph IO is resolved here, before
 * the comparison loop, so no `await` ever sits inside the hot path.
 *
 * A pair is pruned only when the graph has positive knowledge of **both**
 * endpoints; a file the index has never seen is treated as related to everything.
 *
 * ⚠️ **This trades recall for speed.** Reachability is not a proxy for
 * similarity: two files can be identical while having no import path between
 * them, and such a pair *will* be pruned. Measured on the benchmark fixture, the
 * duplication check runs 21.6x faster and reports 70% of the findings
 * (`scratch/benchmark_results.md`). Only use this where that trade is acceptable,
 * and keep it behind an opt-in flag.
 *
 * @example
 * const pruner = await createGraphPruner(context, files);
 * for (const [a, b] of pairs) {
 *   if (mesh.skipPair(a.file, b.file)) continue;   // mesh first — it owns its own accounting
 *   if (pruner.skipPair(a.file, b.file)) continue;
 *   compare(a, b);
 * }
 *
 * @param {GraphPrunerContext | null | undefined} context
 * @param {string[]} files scanned, repo-relative paths
 * @returns {Promise<GraphPruner>}
 */
export async function createGraphPruner(context, files) {
  const graph = context?.graph;
  if (!graph || typeof graph.getRelatedFileSets !== "function") return INERT_PRUNER;
  if (!Array.isArray(files) || files.length < 2) return INERT_PRUNER;

  try {
    if (typeof graph.isAvailable === "function" && !graph.isAvailable()) return INERT_PRUNER;

    const indexed = await graph.getIndexedFiles();
    if (!indexed || indexed.size === 0) return INERT_PRUNER;

    const known = files.filter((file) => indexed.has(file));
    if (known.length < 2) return INERT_PRUNER;

    const related = await graph.getRelatedFileSets(known, GRAPH_PRUNE_DEPTH);
    if (related.size === 0) return INERT_PRUNER;

    // An index with nodes but no reachable edges knows nothing useful; pruning on
    // it would drop every pair rather than only the unrelated ones.
    let edges = 0;
    for (const set of related.values()) edges += set.size;
    if (edges === 0) return INERT_PRUNER;

    let prunedPairs = 0;
    return {
      active: true,
      get prunedPairs() {
        return prunedPairs;
      },
      skipPair(fileA, fileB) {
        const relatedToA = related.get(fileA);
        if (!relatedToA || !related.has(fileB)) return false;
        if (relatedToA.has(fileB)) return false;
        prunedPairs++;
        return true;
      },
    };
  } catch {
    return INERT_PRUNER;
  }
}
