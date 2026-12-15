# Benchmarks

Measured performance of `chekr run` across the V1 → V2 → V2.1 evolution plus the
duplication-pipeline rewrite. All numbers are wall-clock `summary.durationMs`
from `--format agent` output on a single Windows dev machine (Node 24, warm OS
file cache); treat them as indicative, not absolute.

## Workloads

Two synthetic workspaces are generated under `scratch/` (gitignored) by
`scripts/bench.mjs`:

| Bench | Shape | Checker | Findings |
|---|---|---|---|
| `bench-dup` | 180 JS files: 30 duplicated-function groups × 4 variants + 60 unique files | `tests/fixtures/duplication` (whole-function + sub-block LCS pipeline) | 500 issues / 1000 occurrences |
| `bench-io` | 400 trivial JS files | `no-debugger` (per-line regex scan) | 0 issues |

`bench-dup` is compute-bound (pairwise function similarity); `bench-io` is
IO/target-resolution bound.

## Results

### bench-dup — duplication checker, 180 files

| Version | Cold run | Warm run | Notes |
|---|---:|---:|---|
| V1 | ~9.1 s | ~9.1 s | No cache; every run recomputes everything |
| V2 | ~9.4 s | ~1.2–1.5 s | SQLite cache + parallel workers |
| V2.1 | ~10.7 s | ~0.17–0.20 s | O(N) grouping, `checker_meta` zero-import hits, shared snapshots |
| V2.1 + pipeline rewrite | **~1.3–1.5 s** | **~0.13–0.17 s** | Flat `Int32Array` LCS + pair-pruning bounds |

### bench-io — trivial checker, 400 files

| Version | Cold run | Warm run |
|---|---:|---:|
| V1 | ~0.53 s | ~0.53 s |
| V2 | ~0.58 s | ~0.14 s |
| V2.1 | ~0.64 s | ~0.08 s |

## What drove the improvements

- **V2 caching layer** (`chekr-v3.db` → `chekr-v4.db`): unit outcomes, file
  results, and checker KV persisted in SQLite; warm runs skip checker
  execution entirely.
- **V2.1 warm-run fixes**: `file_index` + `checker_meta` joined the LRU prune
  set; env-fingerprint (lockfile + `package.json` stat) in every cache key;
  shared `HydrateCaches` gives identical `FileSnapshot` references; the
  `checker_meta` fast path skips `import()` on warm hits; read-only warm runs
  perform zero SQLite writes.
- **Duplication pipeline rewrite** (`tests/fixtures/duplication/pipeline.ts`):
  recursive LCS replaced by flat `Int32Array` dynamic programming with
  word-based similarity, plus exact length-ratio and character-frequency upper
  bounds that prune candidate pairs before comparison. Verified to produce
  identical findings (500 issues / 1000 occurrences) on the bench.

## Reproducing

```sh
bun run build                 # dist/bin.js must exist
node scripts/bench.mjs        # generate scratch/bench-dup + scratch/bench-io
node scripts/bench.mjs --run  # cold + 2 warm runs per bench, prints timings
```

Flags: `--skip-generate` reuses existing workspaces; `--run` alone regenerates
first. Each bench deletes `.chekr-cache` before the cold run. Non-zero exit
codes from findings are expected and handled by the harness.

## Caveats

- Single-machine, single-run samples; warm numbers depend on OS file cache and
  SQLite page cache state.
- The duplication bench exercises the *fixture* checker shipped in
  `tests/fixtures/duplication`, not a production checker — real-world checker
  cost will differ.
- Cold-run variance of ±20% is normal on Windows; compare medians of several
  runs for decisions.
