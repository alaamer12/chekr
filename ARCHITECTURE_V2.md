# chekr vNext — Incremental Caching, Parallelism & Memory Architecture

## Key Upgrades Implemented

1. **Multi-Layer Persistent SQLite WAL Cache (`src/core/cache/sqlite-store.ts`)**
   - Universal runtime adapter: `bun:sqlite` → `node:sqlite` (Node 22.5+/24+) → `better-sqlite3` → atomic JSON snapshot fallback.
   - Self-healing on startup via `PRAGMA quick_check(1)` + LRU eviction (30 days / table caps) + `WAL checkpoint` on close.
   - **L0 `file_index`:** Stat-first `(mtime_ns, size)` index skips reading unchanged files from disk.
   - **L1 `unit_outcomes`:** Checked on the Main Thread *before* spawning any worker (0 workers, 0 file reads on warm cache hits).
   - **L2 `file_results`:** Multi-version content-addressed cache keyed by `(checker, sourceHash, params, relPath, contentHash)` — survives `git checkout` / branch switches in BOTH directions!
   - **L3 `checker_kv`:** Removed `targetFingerprint` from the KV namespace (fixes global cache poisoning so editing 1 file preserves cached ASTs for the other 999 files) and added `getMany`/`setMany`.

2. **Adaptive xxHash64 (`src/core/hash/fast-hash.ts`)**
   - Automatically selects `Bun.hash.xxHash64` → `@node-rs/xxhash` → `xxhash-wasm` → native `node:crypto` SHA-256 fallback.

3. **Zero Unnecessary Git Subprocesses + Shared Root Walking (`src/core/targets/`)**
   - `mode: "full"` no longer spawns 4 `git.exe` processes per run; true change detection uses content-addressed hashing against `file_index`.
   - Shared single filesystem walk per unique root across multiple targets (`source`, `sourceCode`), bounded to 32 concurrent `readdir` ops (`EMFILE`-safe), with early directory pruning of `.git`, `.chekr-cache`, `node_modules`, and static excluded dirs.
   - Lazy file hydration reads file text ONLY for cache-miss files and affected terminal-excerpt files.

4. **Atomic Zero-Rewrite TypeScript Loader (`src/core/checkers/ts-loader.ts`, `load-checker.ts`)**
   - Check-before-write `_manifest.json` skips redundant transpilation & NTFS writes on warm runs.
   - Atomic temp-and-rename emit eliminates concurrent worker `SyntaxError` / `EBUSY` races.
   - Pre-compiled `compiledHref` is forwarded inside `ExecutionUnit` so workers never re-walk the module graph.

5. **Event-Driven Worker Pool + Watchdog + Abort Fix (`src/core/workers/pool.ts`, `run-unit.ts`)**
   - Fixed the abort-to-inline inversion bug (cancelled tasks immediately return `skipped("cancelled")`).
   - Replaced `setTimeout(4)` busy-wait polling with an event-driven waiter queue.
   - Added per-task stall timeout watchdog (`--timeout <ms>`, default 120s) that kills & respawns only a hung worker.
   - Added `RunMemoryCache` (`src/core/cache/run-memory.ts`) sharing parsed lines, `@chekr-ignore` directives, and custom memoized artifacts across checkers in the same run/worker.
   - Relationship children run concurrently when `failFast === false`.
   - Adaptive inline execution avoids V8 Worker startup overhead on tiny incremental batches (`<= 8` files).

6. **CLI & Examples Enhancements**
   - Added `--no-cache` and `--timeout <ms>` flags to CLI (`parse-argv.ts`, `run-options.ts`, `help.ts`).
   - Throttled `LiveRenderer` (`src/cli/live-renderer.ts`) to ~15 FPS and added a `(cached)` badge.
   - Upgraded `examples/snduk-migration/support/adapter.js` (`scope: "file"` + `context.memory`) and `scope-matcher.js` (compiled `RegExp` cache).

## Optional Speedup Dependencies (Auto-Detected When Installed)

```bash
# On Node.js (optional — works with zero extra installs via node:sqlite + crypto):
npm install @node-rs/xxhash   # or: npm install xxhash-wasm

# On Bun: bun:sqlite + Bun.hash.xxHash64 are built-in natively (zero installs needed!)
```
