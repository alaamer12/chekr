# Performance Benchmark: Code Graph Context (CGC) vs Mesh Optimizer

Every number below is measured. Nothing is extrapolated. Regenerate with:

```bash
node scripts/bench-cgc.js --files=80 --iterations=5 --warmups=2 --modes=all --json=scratch/bench-full.json
```

**Machine:** win32 / x64, Node v22.20.0
**Fixture:** 80 generated `.jsx` files in 20 import-connected clusters, seed `20260803`
**Protocol:** 2 warmup runs discarded per mode, 5 timed iterations, mode order reshuffled every iteration
**Check under test:** `check_code_duplication` (pairwise JSX similarity, threshold 75)

---

## Errata — the previous version of this document was wrong

The earlier report claimed CGC delivered **7.19x** by "pruning the comparison space by reachability". That was not measured, because **CGC was inactive in every run**:

1. `runner.js` injected the graph query context only into the per-file check context, never into the repo-level context the duplication check receives — so `context.graph` was always `undefined` there.
2. No pruning code existed. `graph/query.js` had no relatedness primitive and the check never referenced the graph.
3. The "CGC off" switch, `--experimental.codeGraph.enabled=false`, was silently discarded by the argument parser, so the "Raw" and "CGC Alone" rows executed **byte-identical configurations**.

The 7.19x was the gap between a cold first process and a warm later one. The report also presented an extrapolated 1,000-file row as data, described a quadratic algorithm as "exponential", and was dated in the future. All of that is removed here.

A fourth defect was found while validating the fix: import edges were written in the same pass as file nodes, so any edge whose target had not been created yet failed and was swallowed. The graph reported a healthy `edgeCount` while containing **zero** relationships. Node and edge creation are now two separate passes, and `edgeCount` counts edges actually written.

---

## 1. Measured results (80 files, 5 iterations, median)

| Mode | checkMs (median) | Speedup | Comparisons run | Graph-pruned pairs | Mesh-skipped pairs | Findings |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `baseline` | 71,675 | 1.00x | 2,996 | 0 | 0 | 172 |
| `cgc` | 3,313 | **21.6x** | 120 | 2,876 | 0 | **120** |
| `mesh` | 802 | **89.3x** | 0 | 0 | 0 | 172 |
| `cgc+mesh` | 944 | 75.9x | 0 | 0 | 0 | 120 |
| `incremental` | 1,043 | 68.8x | 0 | 0 | 0 | 120 |
| `mesh-cold` | 68,806 | 1.04x | 2,996 | 0 | 0 | 172 |

`checkMs` is the check phase timed in-process. Node startup and module loading are excluded and tracked separately as `processMs` in `scratch/bench-full.json`.

**Indexing cost: 28,064ms for 80 files, one time.** It is stated here as a standalone line item and is never folded into any speedup above. At this fixture size indexing costs roughly 35 baseline-free runs' worth of time, so CGC only pays for itself on a repo that is checked many times between reindexes.

---

## 2. The headline correction: Mesh wins, not CGC

Mesh is the larger optimization **and** it is lossless — 89.3x with a byte-identical finding set. CGC pruning is 21.6x but it **loses findings**.

Combining them (`cgc+mesh`, 75.9x) is *slower* than Mesh alone (89.3x). Once Mesh has skipped every clean pair there is no comparison work left for pruning to remove, so CGC only adds two graph queries and a set lookup per pair. The original report's suspicion that the two optimizations interact badly was correct in outcome, though not in cause: they do not conflict, the second one simply has nothing left to do. **§3 explains this in full, including why CGC is still worth shipping.**

`mesh-cold` (1.04x) quantifies Mesh's first-run tax: building the cache costs about the same as running unoptimized. Mesh is free from the second run onward, and never free on the first.

---

## 3. Why is `cgc+mesh` *slower* than `mesh` alone — and why keep CGC at all?

This is the single most counter-intuitive row in the table, and it deserves a full answer rather than a footnote. Two optimizations were added, both are real, and turning both on is **142ms worse** than turning only one on (944ms vs 802ms). That is not a bug, a regression, or a conflict. It is the arithmetic of two filters competing for the same work.

### 3.1 They are not additive — they filter the *same* set

There is exactly one expensive thing in this check: a quadratic loop over **2,996 candidate pairs**, each pair running a structural JSX similarity comparison. Both optimizations do the same job — remove pairs from that loop before the comparison runs. They differ only in the question they ask:

| Optimization | Question it asks about a pair | Signal it uses | Loses findings? |
| :--- | :--- | :--- | :--- |
| **Mesh** | "Did *either* of these two files change since the last run?" | Content hashes in `.chekr-cache` (temporal) | No — unchanged pairs replay their cached verdict |
| **CGC** | "Does the import graph connect these two files?" | Graph reachability (structural) | **Yes** — unconnected duplicates are skipped, not replayed |

Because they consume the same input, savings do **not** compose. The pairs they eliminate overlap almost completely, so the total is `max(saving_A, saving_B)`, never `saving_A + saving_B`. Whichever filter runs first takes the credit; the second one inherits whatever is left.

### 3.2 On a warm cache, Mesh leaves nothing behind

The ordering inside `check_code_duplication.js` is deliberate — `mesh.skipPair()` is consulted **before** `pruner.skipPair()`, because Mesh also owns the `skippedPairs` accounting and the `restoreCachedViolations()` replay. Hiding a pair from Mesh would corrupt its bookkeeping and silently drop cached findings. So the pipeline is:

```
2,996 candidate pairs
      │
      ├─ mesh.skipPair()  → skips 2,996 (nothing changed since last run)
      │
      ├─ pruner.skipPair() → sees 0 pairs, prunes 0
      │
      └─ comparisonsRun = 0
```

Read the `cgc+mesh` row again with that in mind: `Comparisons run = 0`, `Graph-pruned pairs = 0`. CGC pruned **literally nothing**. There was nothing for it to prune.

### 3.3 So where does the 142ms go?

CGC's cost is *fixed*, paid at startup regardless of how much work it ends up saving. `createGraphPruner()` runs before the comparison loop and unconditionally:

1. Opens the graph engine and validates the index manifest.
2. Issues `getIndexedFiles()` — one Cypher query returning every `File` node.
3. Issues `getRelatedFileSets(paths, 2)` — one batched Cypher query over the whole 80-file candidate set.
4. Materializes the result into a `Map<string, Set<string>>` (80 entries, one set each).
5. Adds one `skipPair()` call — two `Set.has()` lookups — per candidate pair reached.

Steps 1–4 are the bulk of the 142ms and they happen **whether or not a single pair gets pruned**. That is the entire delta:

```
944ms (cgc+mesh)  −  802ms (mesh)  =  142ms  =  CGC's fixed setup cost with zero payoff
```

It is unamortized overhead, not interference. Nothing is being computed twice and no lock is being contended. CGC simply arrived at an empty queue and still had to pay admission.

### 3.4 Then why was CGC added at all?

Because **Mesh's 89.3x does not exist on the run that matters most.** Compare the two rows that are usually skimmed past:

| Mode | checkMs | Speedup |
| :--- | ---: | ---: |
| `baseline` (no optimization) | 71,675 | 1.00x |
| `mesh-cold` (Mesh, empty cache) | 68,806 | **1.04x** |

On a cold cache Mesh is worth **4%** — statistical noise. It is a *memoizer*: it can only answer "this pair was fine last time" when there *was* a last time. Every one of these situations defeats it entirely:

- **First run in a repository.** No cache exists. 1.04x.
- **Fresh clone / new contributor's first `chekr run`.** Same.
- **CI without cache restore** — the common case for pull-request builds, and for any pipeline where the cache key changed (lockfile bump, Node version bump, tool upgrade).
- **Cache invalidated by branch or HEAD change** (`diff-cache.js` correctly rejects a cache from a different branch).
- **A wide change**: a dependency bump, a formatter sweep, a codemod, a rename touching 200 files. Every touched file dirties every pair it participates in, so Mesh's skip rate collapses toward zero exactly when the run is largest.

In all of those cases CGC is the *only* optimization still working, because reachability is a property of the code itself and is completely indifferent to cache warmth:

| Mode | checkMs | Speedup | Pairs pruned |
| :--- | ---: | ---: | ---: |
| `baseline` | 71,675 | 1.00x | 0 of 2,996 |
| `cgc` | 3,313 | **21.6x** | **2,876 of 2,996 (96%)** |

**21.6x on a cold cache, where Mesh delivers 1.04x.** That is the reason CGC exists. The two optimizations do not stack, but they cover *disjoint failure modes*: Mesh handles "small change, warm cache", CGC handles "cold cache or wide change". Neither subsumes the other.

### 3.5 The trade-off you are accepting, restated plainly

CGC's 21.6x is **not free** — it costs 30% of the findings (see §4). `cgc+mesh` therefore buys you exactly one thing: a guaranteed floor on a cold cache, at the price of 142ms on a warm one *and* the recall loss on every run. It is insurance, and insurance has a premium.

### 3.6 Which mode to actually use

| Situation | Recommended | Why |
| :--- | :--- | :--- |
| Local incremental dev loop, warm cache | **Mesh alone** (`optimize: true`, no `--cgc`) | 89.3x and lossless. Adding `--cgc` costs 142ms and 52 findings for zero benefit. |
| Pre-merge / release gate, correctness critical | **Mesh alone**, or `baseline` if the cache is untrusted | Never trade findings on a gate. Recall must be 100%. |
| First run in a repo, fresh clone | **`--cgc`** | Mesh has no cache to work from (1.04x); CGC is the only thing that helps. |
| CI without cache restore | **`--cgc`** | Same as above — and be explicit that findings are partial. |
| Wide change (codemod, dep bump, format sweep) | **`--cgc`** | Mesh's skip rate collapses when most files are dirty. |
| Cache warmth unknown at invocation time | **`cgc+mesh`** | Pays 142ms + recall for a guaranteed cold-cache floor. |

If your cache is reliably warm, drop `--cgc` and take the 802ms and the full 172 findings. CGC is a fallback for the runs where Mesh cannot help, not an upgrade to the runs where it can.

---

## 4. Graph pruning trades recall for latency

This is the important finding and it contradicts the original design assumption.

| | Lossless modes | Pruning modes |
| :--- | ---: | ---: |
| Findings | 172 | 120 |
| Recall | 100% | **69.8%** |
| Missed | — | **52** |

CGC skipped 2,876 of 2,996 candidate pairs (96%), which is where the 21.6x comes from. But 52 real duplicates live in pairs of files that the import graph shows as unrelated. **Reachability is not a proxy for similarity** — two teams can independently write the same component with no import path between them, and that is precisely the duplication worth reporting.

The pruner is deliberately conservative already: it skips a pair only when the graph has positive knowledge of *both* endpoints, and any file missing from the index is treated as related to everything. That is not sufficient, because the loss comes from files the graph knows well and correctly reports as unconnected.

**Consequence:** CGC stays `enabled: false` by default and is documented as a speed/recall trade-off, not a free optimization. Use `--cgc` to opt in when a 30% recall loss is an acceptable price for a 21.6x faster duplication pass; use Mesh (`optimize: true` + cache) when findings must be complete.

The benchmark harness enforces this distinction rather than papering over it: lossless modes must all produce the same violation digest, pruning modes must all produce the same digest, and the recall delta between the groups is reported as a number. Any disagreement *within* a group exits non-zero.

---

## 5. Complexity, stated correctly

The duplication check is **quadratic** in the number of extracted components, not exponential. On this fixture 80 files yielded 2,996 candidate pairs after the existing local filters (same-file, length-ratio, scope-root).

No claim is made here about 200, 400 or 1,000 files, because no such run was measured. To measure one:

```bash
node scripts/bench-cgc.js --files=400 --iterations=10 --warmups=3 --modes=all --json=scratch/bench-400.json
```

Be aware that `baseline` and `mesh-cold` grow quadratically — at 80 files they already take ~70s per iteration. Restrict the mode list (`--modes=mesh,cgc+mesh,incremental`) for large fixtures.

---

## 6. Harness configuration

| Flag | Default | Purpose |
| :--- | :--- | :--- |
| `--files` | 80 | fixture size, rounded up to whole 4-file clusters |
| `--iterations` | 5 | timed runs per mode |
| `--warmups` | 2 | discarded runs per mode |
| `--modes` | `all` | comma list from the mode table above |
| `--seed` | 20260803 | fixture reproducibility |
| `--json` | none | machine-readable output |
| `--keep-fixture` | false | retain the generated fixture for debugging |

Each mode has its own `cacheDir`. Sharing one cache made results order-dependent: `mesh-cold` wiped and repopulated the cache that the warm modes then replayed.

---

*Generated 2026-08-03 from `scripts/bench-cgc.js`. Raw data: `scratch/bench-full.json`.*
