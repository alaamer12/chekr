---
sessionId: session-260803-201721-w34i
---

# Findings

### Verdict: the benchmark numbers are not measuring what they claim

`scratch/benchmark_results.md` claims CGC prunes the comparison space by reachability and delivers 7.19x. **CGC was provably inactive during every run.** Three independent defects combine to produce the nonsensical table.

---

### Defect 1 — CGC is never handed to repo-level checks (root cause)

`packages/cli/src/lib/core/runner.js` builds **two different context objects**:

 Context | Line | Has `graph`? | Used by |
 :-- | :-- | :-- | :-- |
 repo-level context | `runner.js:336-347` | ❌ **no `graph` key** | `repoFn` / `checkProject` |
 per-file context | `runner.js:421-431` | ✅ `graph: globalConfig._graphQueryContext \|\| null` | `check.fn` |

`examples/check_code_duplication.js` exports `checkCodeDuplicationRepo` — a **repoFn**. It receives the repo-level context, which has no `graph`. The graph query context is built and assigned to `globalConfig._graphQueryContext` (`runner.js:803` / `runner.js:817`) and then **never reaches the only check that the benchmark exercises.**

### Defect 2 — the check contains no pruning logic at all

`checkCodeDuplicationRepo` prunes pairs by three purely local heuristics:

- `a.file === b.file`
- `lengthRatio(a, b) < MIN_LENGTH_RATIO` (0.55)
- `scopeRoot(a.file) === scopeRoot(b.file)` — first path segment only

There is **no reference to `context.graph`** anywhere in the file. `graph/query.js` exposes no pruning primitive either — the closest is `getAffectedFiles`, which fans out one sequential `getImpactRadius` query **per file** (`query.js:110-115`), i.e. N round trips. "Reduces the comparison space from millions of pairs to a few hundred" describes code that does not exist.

### Defect 3 — the CGC "off" switch was silently swallowed

`scratch/deep_compare_benchmark.js:33` disables CGC with:

```
--experimental.codeGraph.enabled=false
```

`packages/cli/src/argv/parse-argv.js:43`:

```js
if (!isKnownOption(optionName) && !optionName.includes(".")) {
  throw new Error(`Unknown option: --${optionName}`);
}
```

Any flag containing a dot **bypasses unknown-option validation**. It is stored as flag key `"experimental.codeGraph.enabled"` and `argv/cli-to-config-patch.js` never reads it. There is no `--no-cgc` in `cli/command-registry.js`.

**Consequence: RUN 1 ("Raw, No Index") and RUN 2 ("CGC Alone") executed byte-identical configurations.** The 7.19x is not an optimization — it is the cost difference between a cold first process and a warm second one.

---

### Why the numbers look "weird" in exactly the way they do

 Reported row | What actually happened |
 :-- | :-- |
 Raw 5,120ms | **First** invocation ever: cold OS page cache, cold Node module graph, cold `.chekr-cache` creation. Single un-warmed iteration. |
 CGC Alone 712ms | Identical config to Raw, but 3rd process in sequence with everything warm. |
 Mesh + CGC 830ms | Mesh adds per-file hashing + cache read/write IO (`runner.js:512-519`). On a ~100-file sample that IO **exceeds** the pair-comparison work it eliminates, so the "combined optimization" is genuinely slower. |
 Incremental 673ms | Same warm path, no graph involvement. |

So the anomaly the user spotted is real, but inverted from the stated cause: **Mesh is not fighting CGC — CGC was never there.** Mesh alone is slower than no-Mesh at this scale because its fixed cache overhead is not amortized.

### Secondary integrity problems in the report

- "Data extrapolated from large-scale testing on 20,000+ functions" — the 1,000-file row is **extrapolated**, then presented as measured.
- "Scaled to 1,000 files, this would take hours" — unmeasured speculation.
- "exponential growth curve" — the algorithm is quadratic, not exponential.
- Indexing cost "15-20m for 1,000 files" would dwarf every saving claimed.
- `scratch/benchmark-cgc/` no longer exists, so nothing in the report is reproducible.
- Dated `2026-07-12` — a future date.

# Requirements

### Overview & Goals

Make CGC a real, measured optimization for repo-level checks, make it impossible for a benchmark toggle to be silently ignored, and replace the misleading report with reproducible numbers from a committed harness.

### Scope

**In scope**

- Inject the graph query context into the repo-level check context in `runner.js`.
- Add a batched, single-round-trip **relatedness/pruning API** to `graph/query.js`.
- Use that API in `examples/check_code_duplication.js` to prune the candidate pair space, composed correctly with the Mesh optimizer.
- Add real `--cgc` / `--no-cgc` CLI flags.
- Make unknown dotted flags fail loudly instead of being swallowed.
- Deterministic fixture generator + multi-mode benchmark harness under `scripts/`.
- Rewrite `scratch/benchmark_results.md` from actual measurements.

**Out of scope**

- Changing the LadybugDB/Kuzu engine or schema (`graph/engine.js`, `graph/schema.js`).
- Changing the duplication scoring algorithm (`jsx-dedup.js`) or the 75 threshold.
- Retrofitting CGC pruning into other checks.
- Any 1,000-file or extrapolated claim.

### User Stories

- As a maintainer, I want `context.graph` available in repo-level checks so relationship-aware checks are actually possible.
- As a maintainer, I want `--no-cgc` to genuinely disable CGC so an A/B benchmark is valid.
- As a maintainer, I want a mistyped flag to fail the run rather than silently invalidate my measurements.
- As a user of a large repo, I want the duplication check to skip pairs the graph proves are unrelated.
- As a reader, I want the benchmark report to contain only numbers I can regenerate with one command.

### Functional Requirements

1. Repo-level `context` exposes `graph` with the same value and semantics as the per-file context.
2. `--no-cgc` forces `experimental.codeGraph.enabled = false`; `--cgc` forces it on. `--no-cgc` wins if both are passed.
3. An unrecognized `--a.b.c` flag throws `Unknown option`, exactly as a non-dotted flag does.
4. Graph pruning is **advisory and fail-open**: if the graph is missing, stale, empty, or errors, the check degrades to today's exact behavior and produces **identical violations**.
5. Pruning and Mesh compose without double-counting: a pair skipped by either is counted once, and cached violations restored by `mesh.complete()` are not dropped because CGC pruned their pair.
6. The harness reports, per mode, min/median/mean/stddev over N iterations after W warmups, plus pair-space counters (`candidatePairs`, `graphPrunedPairs`, `meshSkippedPairs`, `comparisonsRun`).
7. A single command runs the full suite; fixture size, iterations, and warmups are configurable.

### Non-Functional Requirements

- **Correctness over speed:** violation sets must be byte-identical across all modes on the fixture. A mode that changes results is a failure, not a speedup.
- **No unhandled rejection** may escape a graph query; every call site is guarded.
- **No resource leak:** the graph engine opened in `runner.js` is closed on normal exit, on `bail`, and on `SIGINT` (`runner.js:830-839`).
- **Concurrency safety:** graph lookups are resolved into an immutable structure *before* the batched comparison loop, so nothing shared is mutated across `await` points.
- Backwards compatible: CGC stays `enabled: false` by default (`config/defaults.js:29-31`).

# Technical Design

### Current Implementation

```
packages/cli/src/
  argv/parse-argv.js            ← :43 dotted flags bypass validation
  argv/cli-to-config-patch.js   ← :88-92 flag→config patch, no cgc entry
  cli/command-registry.js       ← :14-18 boolean option table
  lib/core/runner.js            ← :336-347 repo ctx (no graph)
                                   :421-431 per-file ctx (has graph)
                                   :786-828 graph engine bootstrap
                                   :830-839 SIGINT handler
  lib/core/graph/query.js       ← createQueryContext, no pruning primitive
  lib/utils/mesh-optimizer.js   ← createMeshOptimizer (exported as @chekr/cli/mesh)
examples/check_code_duplication.js ← repoFn, uses mesh, never uses graph
```

### Key Decisions

1. **Single shared context factory.** Rather than adding a second `graph:` line to the repo context, extract one `buildCheckContext()` helper in `runner.js` used by both call sites. The bug exists precisely *because* two context objects drifted apart; patching one line invites the same drift again.
2. **One batched Cypher query, not N.** `getRelatedFileSets(paths, depth)` issues a single query over the whole candidate set and returns a `Map<string, Set<string>>`. This avoids repeating the `getAffectedFiles` N-round-trip mistake and keeps graph cost off the hot loop.
3. **Pruning is advisory and fail-open.** Reachability is a *heuristic* for duplication, not a proof — two identical components can be graph-unrelated. So the graph may only prune pairs when it has **positive knowledge of both endpoints**; any file absent from the graph is treated as "related to everything". This makes the optimization safe by construction and keeps violation sets stable.
4. **Resolve the graph before the loop.** All graph IO happens in one `await` up front; the batched comparison loop stays synchronous per batch. No shared state is touched across `await` boundaries — this preserves the existing race-free invariant documented at `check_code_duplication.js:337-338`.
5. **Explicit flags + strict parsing, both.** `--cgc`/`--no-cgc` gives benchmarks a real switch; failing on unknown dotted flags guarantees no future toggle is silently swallowed. The fixture also ships two config files so the harness can cross-validate the flag path against the config path.
6. **Benchmark measures in-process, not wall-clock of `node`.** Timing whole processes conflates Node startup and module loading with check time. The harness times the check phase and reports process overhead separately.

### Proposed Changes

**1. `argv/parse-argv.js`** — remove the `&& !optionName.includes(".")` escape hatch so dotted flags are validated like any other. Registered dotted config-path flags (if any are intended) must be declared in the registry.

**2. `cli/command-registry.js` + `argv/cli-to-config-patch.js`** — register boolean `cgc` and `no-cgc`; patch:

```js
if (flags.cgc === true) patch.experimental = { ...patch.experimental, codeGraph: { enabled: true } };
if (flags["no-cgc"] === true) patch.experimental = { ...patch.experimental, codeGraph: { enabled: false } };
```

Deep-merge with any `experimental` already in the patch; `no-cgc` applied last so it wins.

**3. `lib/core/runner.js`**

- Extract `buildCheckContext({ resolved, cwd, globalConfig, checkId, stepNum, violations, extra })`; use it for the repo context (`:336`) and the per-file context (`:421`). Repo context gains `graph`, `ignoreMarker`, and `options` for free.
- Close `graphEngine` in the `finally` block and in `sigintHandler`, guarded so a double close is a no-op.

**4. `lib/core/graph/query.js`** — add to `GraphQueryContext`:

```js
/**
 * Batched relatedness lookup. One query for the whole set.
 * @param {string[]} paths
 * @param {number} [depth=2]
 * @returns {Promise<Map<string, Set<string>>>} path -> related paths (excludes self)
 */
async getRelatedFileSets(paths, depth = 2)

/**
 * @returns {Promise<Set<string>>} every File path present in the index
 */
async getIndexedFiles()
```

Both return empty containers when `!engine.isAvailable()`, and wrap `engine.query` in `try/catch` so a malformed index can never reject into a check.

**5. `examples/check_code_duplication.js`** — add a graph pruner between candidate collection and the batch loop:

```js
const pruner = await createGraphPruner(context, files); // fail-open, resolves all IO up front
// ...inside candidate collection, after shouldCompareCandidates:
if (mesh.skipPair(a.file, b.file)) continue;
if (pruner.skipPair(a.file, b.file)) { graphPruned++; continue; }
allTasks.push({ a, b });
```

`createGraphPruner` returns an inert `{ skipPair: () => false, prunedPairs: 0 }` when `context.graph` is null/unavailable/empty. Counters are surfaced through the object returned by `mesh.complete()` so the runner and harness can report them.

**Ordering note:** `mesh.skipPair` is checked *first* because it also drives `mesh`'s internal `skippedPairs` accounting and cached-violation restoration; graph pruning must not hide a pair from Mesh's bookkeeping.

**6. `scripts/`** — `bench-fixture.js` (deterministic, seeded generator: N files, a known number of true duplicate clusters, a realistic import graph) and `bench-cgc.js` (mode matrix, warmups, iterations, statistics, violation-equivalence assertion, JSON + Markdown output).

### Data Models / Contracts

```js
/** @typedef {object} GraphPruner
 *  @property {(fileA: string, fileB: string) => boolean} skipPair
 *  @property {number} prunedPairs
 *  @property {boolean} active
 */

/** Benchmark mode matrix */
/** @typedef {object} BenchMode
 *  @property {string} id            // "baseline" | "cgc" | "mesh" | "cgc+mesh" | "incremental"
 *  @property {boolean} cgc
 *  @property {boolean} cache        // Mesh requires cache
 *  @property {boolean} warmCache
 */

/** @typedef {object} BenchSample
 *  @property {number} checkMs
 *  @property {number} processMs
 *  @property {number} candidatePairs
 *  @property {number} graphPrunedPairs
 *  @property {number} meshSkippedPairs
 *  @property {number} comparisonsRun
 *  @property {number} violationCount
 *  @property {string} violationDigest  // sha256 of sorted logicalIds — must match across modes
 */
```

### Components

 Component | Change |
 :-- | :-- |
 `runner.js` `buildCheckContext` | **new** — single source of truth for check context; kills the two-context drift |
 `runner.js` graph bootstrap | **modified** — engine closed on all exit paths |
 `graph/query.js` | **modified** — `getRelatedFileSets`, `getIndexedFiles`, error-guarded |
 `parse-argv.js` | **modified** — dotted flags validated |
 `cli-to-config-patch.js` | **modified** — `--cgc` / `--no-cgc` |
 `check_code_duplication.js` | **modified** — graph pruner composed with Mesh |
 `scripts/bench-fixture.js` | **new** — seeded fixture generator |
 `scripts/bench-cgc.js` | **new** — mode matrix harness |
 `scratch/benchmark_results.md` | **rewritten** — measured only |

### Architecture Diagram

```mermaid
graph TD
    CLI["chekr run --no-cgc"] --> P[parse-argv.js<br/>validates dotted flags]
    P --> Patch[cli-to-config-patch.js<br/>--cgc / --no-cgc]
    Patch --> RC[resolveConfig]
    RC --> RN[runner.js runSteps]
    RN --> GE["createGraphEngine<br/>+ createQueryContext"]
    GE --> BC["buildCheckContext()<br/>NEW shared factory"]
    BC -->|graph| REPO["repo context<br/>(was missing graph)"]
    BC -->|graph| FILE[per-file context]
    REPO --> DUP[checkCodeDuplicationRepo]
    DUP --> GP["createGraphPruner<br/>fail-open, IO up front"]
    GP --> Q["getRelatedFileSets()<br/>single batched query"]
    DUP --> MO[createMeshOptimizer]
    DUP --> CMP["batched compareBlocks"]
    BENCH["scripts/bench-cgc.js"] --> CLI
    FIX["scripts/bench-fixture.js"] --> BENCH
```

### Risks

 Risk | Mitigation |
 :-- | :-- |
 Graph pruning hides real duplicates | Prune only with positive knowledge of **both** endpoints; unknown file ⇒ never pruned. Harness asserts identical `violationDigest` across all modes. |
 Stale index prunes wrongly | Reuse the existing staleness/manifest check (`graph/index.js`, `getManifest()?.fileCount`); treat stale as unavailable. |
 Mesh cached violations lost for graph-pruned pairs | Mesh is consulted before the pruner; `restoreCachedViolations()` is keyed on `_files` and unaffected by pruning. Covered by a dedicated test. |
 Race on shared state across `await` | All graph IO completed before the batch loop; loop bodies stay synchronous (preserves the invariant at `check_code_duplication.js:337`). |
 Unhandled rejection from Cypher | Every graph call wrapped; pruner degrades to inert. |
 Strict dotted-flag parsing breaks an existing user script | Dotted flags never worked (silently dropped), so no working behavior regresses; release note documents `--cgc`/`--no-cgc`. |
 Engine handle leak / locked DB dir | Close in `finally` + `SIGINT`, idempotent. |
 Benchmark still measures cold start | Warmups discarded; check phase timed in-process; process overhead reported separately. |

# Benchmark Plan

### Why the old harness cannot be salvaged

`scratch/deep_compare_benchmark.js` has: 1 iteration per mode, no warmup, an inert CGC toggle, timing that includes `node` startup, run order that maps monotonically onto cache warmth, and a fixture directory that no longer exists. Every one of these biases points the same direction. It is replaced, not patched.

### Mode matrix

 Mode | CGC | Cache/Mesh | Cache state | Isolates |
 :-- | :-- | :-- | :-- | :-- |
 `baseline` | off | off | n/a | true `O(N²)` cost |
 `cgc` | **on** | off | n/a | graph pruning **alone** |
 `mesh` | off | on | warm | Mesh **alone** |
 `cgc+mesh` | **on** | on | warm | combined |
 `incremental` | on | on | warm, 1 file touched | single-file change path |
 `mesh-cold` | off | on | cold | Mesh's first-run cache-build tax |

`mesh-cold` exists specifically to quantify the overhead that made "Mesh + CGC" look slower.

### Protocol

1. Generate a seeded fixture (default 80 files, fixed duplicate clusters, realistic import graph).
2. `chekr index` once; record indexing cost **separately** — it is never folded into a speedup.
3. Per mode: **2 warmup runs discarded**, then **5 timed iterations**.
4. Randomize mode order across iterations so cache/OS warmth cannot alias onto mode identity.
5. Report **median** (headline) plus min/mean/stddev; report `checkMs` and `processMs` separately.
6. Collect pair-space counters so a speedup claim is backed by "pairs skipped", not just a clock.
7. **Assert `violationDigest` is identical across every mode.** Any divergence fails the suite.

### Configuration

```bash
bun scripts/bench-cgc.js --files=80 --iterations=5 --warmups=2 --modes=all --json=scratch/bench.json
```

 Flag | Default | Purpose |
 :-- | :-- | :-- |
 `--files` | 80 | fixture size |
 `--iterations` | 5 | timed runs per mode |
 `--warmups` | 2 | discarded runs per mode |
 `--modes` | `all` | comma list from the matrix |
 `--seed` | fixed | fixture reproducibility |
 `--json` | none | machine-readable output |
 `--keep-fixture` | false | retain fixture for debugging |

### Full-suite command (deliverable)

A single documented command for a heavier, statistically stronger run:

```bash
bun scripts/bench-cgc.js --files=400 --iterations=10 --warmups=3 --modes=all --json=scratch/bench-full.json
```

This is handed over as the "full suite" entry point; the default small profile stays fast for routine use.

### Reporting rules for the rewritten `benchmark_results.md`

- Only measured numbers. **No extrapolation, no "would take hours".**
- Indexing cost stated as a separate line item, never amortized into a speedup.
- Complexity described as **quadratic**, not exponential.
- Every table states fixture size, iteration count, warmup count, and machine.
- The exact regeneration command is embedded in the document.
- If the honest result is "Mesh adds net overhead at this scale", that is what gets written.

# Testing

### Validation Approach

Correctness is gated first, performance second. The suite must prove that no optimization changes results before any timing is believed.

### Key Scenarios

1. **Repo context exposes graph** — unit test on `runStep` asserting a `repoFn` receives a non-null `context.graph` when CGC is enabled, and `null` when disabled. This is the regression test for the root cause.
2. **Context parity** — assert the repo and per-file contexts expose the same `graph` value, so the two-context drift cannot silently return.
3. **`--no-cgc` actually disables** — `cli-to-config-patch.js` test: flag ⇒ `experimental.codeGraph.enabled === false`; `--cgc` ⇒ `true`; both ⇒ `false`.
4. **Dotted flags rejected** — `parse-argv.js` test: `--experimental.codeGraph.enabled=false` now throws `Unknown option`. This is the test that makes the original mistake impossible to repeat.
5. **Batched pruning query** — `getRelatedFileSets` returns correct sets and issues **one** `engine.query` call for an N-path input (spy on the engine).
6. **Pruning does not change results** — run the duplication check on the fixture with and without the graph; assert identical sorted `logicalId` sets.
7. **Mesh + pruning compose** — extend `__tests__/mesh-integration.test.js`: with both active, `meshSkippedPairs` is still reported and cached violations are still restored by `mesh.complete()`.

### Edge Cases

- `context.graph` is `null` ⇒ inert pruner, current behavior.
- Graph available but `manifest.fileCount === 0` ⇒ inert pruner.
- File present in scan but absent from the index ⇒ its pairs are **never** pruned.
- `engine.query` throws / index corrupt ⇒ caught, inert pruner, run succeeds.
- Empty file list, single file, zero components ⇒ no crash, no NaN in stats.
- `SIGINT` mid-run ⇒ graph engine closed, no locked DB directory.
- Double close of the engine ⇒ no-op, no throw.
- Every candidate pair pruned ⇒ `comparisonsRun === 0`, empty violation list, no division-by-zero in reporting.

### Test Changes

- **New** `__tests__/core/graph/query-pruning.test.js` — `getRelatedFileSets`, `getIndexedFiles`, error paths, single-query assertion.
- **New** `__tests__/core/runner-repo-context.test.js` — repo/per-file context parity and `graph` presence.
- **Extend** `__tests__/mesh-integration.test.js` — Mesh + graph-pruner composition.
- **Extend** `packages/cli/__tests__` argv coverage — `--cgc` / `--no-cgc`, dotted-flag rejection.
- **Harness self-check** — `bench-cgc.js` fails non-zero on any `violationDigest` mismatch.
- Existing `__tests__/core/graph/indexer.test.js` and `mesh-optimizer.test.js` must stay green unmodified.

### Skill usage

Per `AGENTS.md`, `.cursor/skills/code-review-and-quality/SKILL.md` will be read in full and its five-axis review applied to the `runner.js` context refactor and the new pruning path before the work is reported complete.

# Delivery Steps

### ✓ Step 1: Make CGC reachable from repo-level checks and close the engine safely
A `repoFn` receives a working `context.graph`, and the graph engine is released on every exit path.

- Extract a single `buildCheckContext()` factory in `packages/cli/src/lib/core/runner.js` and use it for **both** the repo-level context (currently `:336-347`, missing `graph`) and the per-file context (`:421-431`), eliminating the drift that caused the bug.
- Repo context now exposes `graph`, `ignoreMarker`, and `options` consistently with the per-file context.
- Close `graphEngine` in the `runSteps` `finally` block and in `sigintHandler` (`:830-839`), guarded so a repeated close is a no-op and the DB directory is never left locked.
- Add `__tests__/core/runner-repo-context.test.js`: a `repoFn` sees non-null `context.graph` when CGC is enabled, `null` when disabled, and both contexts expose the same graph value.

### ✓ Step 2: Add honest CGC CLI flags and reject silently-swallowed dotted flags
`--cgc` / `--no-cgc` genuinely toggle CGC, and a mistyped dotted flag fails the run instead of being ignored.

- **Revised with user approval:** dotted flags are a legitimate, tested feature (`--<step-selector>.<KEY>=<value>`) and parse time cannot know the step list. Instead of removing the `parse-argv.js` escape hatch, the unknown-selector *warning* in `engine.js` was escalated to a thrown `ConfigError`, so `--experimental.codeGraph.enabled=false` now aborts the run.
- Register boolean `cgc` and `no-cgc` options in `packages/cli/src/cli/command-registry.js` and document them in `cli/help.js` and `docs/CLI.md`.
- In `packages/cli/src/argv/cli-to-config-patch.js`, deep-merge `experimental.codeGraph.enabled` from the flags, applying `no-cgc` last so it wins when both are passed.
- Add argv tests: `--cgc` ⇒ `enabled: true`, `--no-cgc` ⇒ `false`, both ⇒ `false`, and `--experimental.codeGraph.enabled=false` now throws `Unknown option`.

### ✓ Step 3: Add a batched, fail-safe relatedness API to the graph query context
`context.graph` can answer "are these two files related?" for a whole candidate set in one query, and never throws.

- Add `getRelatedFileSets(paths, depth = 2)` to `packages/cli/src/lib/core/graph/query.js`, returning `Map<string, Set<string>>` from a **single** Cypher query over the whole input set — deliberately avoiding the N-round-trip pattern in the existing `getAffectedFiles` (`query.js:110-115`).
- Add `getIndexedFiles()` returning the set of every `File` path in the index, used to distinguish "unrelated" from "unknown".
- Wrap both in `try/catch` and return empty containers when `!engine.isAvailable()`, so a corrupt or stale index degrades instead of rejecting into a check.
- Extend the `GraphQueryContext` typedef and the corresponding entries in `types/chekr.config.d.ts`.
- Add `__tests__/core/graph/query-pruning.test.js` covering correct sets, the single-query assertion via an engine spy, empty input, and the throwing-engine path.

### ✓ Step 4: Prune the duplication pair space with the graph, composed safely with Mesh
`checkCodeDuplicationRepo` skips graph-unrelated pairs while producing an identical violation set.

- Add `createGraphPruner(context, files)` to `examples/check_code_duplication.js` (mirrored in `scratch/check_code_duplication.js`): resolves **all** graph IO in one `await` before the comparison loop and returns `{ skipPair, prunedPairs, active }`.
- Return an inert pruner when `context.graph` is null, unavailable, or the index is empty — preserving today's exact behavior.
- Prune only when the graph has positive knowledge of **both** endpoints; any file absent from the index is treated as related to everything, so no real duplicate can be hidden.
- Insert `pruner.skipPair` **after** `mesh.skipPair` in the fast-path (`:370`) and fuzzy-path (`:399`) loops so Mesh's `skippedPairs` accounting and `restoreCachedViolations()` remain correct.
- Keep every loop body synchronous between `await` points, preserving the race-free invariant documented at `:337-338`.
- Surface `candidatePairs`, `graphPrunedPairs`, and `comparisonsRun` through the `mesh.complete()` result payload.
- Extend `__tests__/mesh-integration.test.js` to assert Mesh + pruner composition and unchanged cached-violation restoration.

### ✓ Step 5: Build the seeded fixture generator and multi-mode benchmark harness
One command produces statistically meaningful, reproducible numbers with a correctness gate.

- Add `scripts/bench-fixture.js`: seeded deterministic generator producing N files with a fixed number of true duplicate clusters and a realistic import graph, plus two `chekr.config.js` variants (CGC on / off) so the flag path can be cross-validated against the config path.
- Add `scripts/bench-cgc.js` implementing the mode matrix `baseline`, `cgc`, `mesh`, `cgc+mesh`, `incremental`, `mesh-cold` — with `mesh-cold` included specifically to quantify the cache-build overhead that made the combined run look slower.
- Discard 2 warmup runs per mode, time 5 iterations, randomize mode order across iterations, and report median plus min/mean/stddev, with `checkMs` separated from `processMs`.
- Record `candidatePairs`, `graphPrunedPairs`, `meshSkippedPairs`, `comparisonsRun` so every speedup claim is backed by pairs actually skipped.
- Compute a `violationDigest` (sha256 of sorted `logicalId`s) per run and **exit non-zero on any mismatch across modes**.
- Support `--files`, `--iterations`, `--warmups`, `--modes`, `--seed`, `--json`, `--keep-fixture`; report indexing cost as a separate line item, never amortized into a speedup.

### ✓ Step 6: Run the suite and rewrite the report with measured-only numbers
`scratch/benchmark_results.md` contains only figures regenerable from the committed harness.

- Delete the obsolete `scratch/deep_compare_benchmark.js`, `compare_benchmark.js`, `incremental_benchmark.js`, and `benchmark_parallel.js` now superseded by `scripts/bench-cgc.js`.
- Run the default small profile, then the documented full-suite command `bun scripts/bench-cgc.js --files=400 --iterations=10 --warmups=3 --modes=all --json=scratch/bench-full.json`.
- Rewrite `scratch/benchmark_results.md`: real measured table with fixture size, iteration/warmup counts and machine; indexing cost as a standalone line; pair-space counters alongside timings; the exact regeneration command embedded.
- Remove every extrapolated claim (the 1,000-file row, "would take hours"), correct "exponential" to "quadratic", and fix the future-dated timestamp.
- Add an explicit errata note explaining that the original 7.19x was cold-start bias with CGC inactive, so the record is corrected rather than quietly overwritten.
- Apply the five-axis review from `.cursor/skills/code-review-and-quality/SKILL.md` to the `runner.js` refactor and the pruning path, and state the skills used in the final report.