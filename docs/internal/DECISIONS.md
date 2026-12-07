# CHEKR Design Decisions

- **DD-01..DD-16:** vNext core boundaries, `defineConfig`/`defineChecker`, explicit registration, one-read snapshots, canonical issues/occurrences, typed same-line suppression, checker-scoped cache, deterministic grouping, pure reporters, run-local cancellation, no shims.
- **DD-17:** Leading JSDoc module docstring extraction (`src/core/checkers/docstring.js`).
- **DD-18:** Hierarchical parent/child families with `familyType: "group"` (parallel) vs `"relationship"` (sequential shared-`prepare`).
- **DD-19:** Zero-config parallel execution (`concurrency: "auto"`, `isolation: "worker"`) with `process` and `inline` overrides.
- **DD-20:** Worker-local target snapshot caching by `(targetName, targetFingerprint)`.
- **DD-21:** Real-time `stderr` live progress tree (`live-renderer.js`) and Biome-style code frames (`terminal.js`).
- **DD-22:** Zero-dependency stdlib execution core for instant startup and drop-in portability.
- **DD-23:** Model C Three-Contract error & warning system (`src/errors/`) with segregated 4-part payloads, `internal`/`external` origin, secret redaction, and `{DOMAIN}-{NNN}` catalog (`docs/architecture/error-architecture.md`).
- **DD-24:** Single closed override composition seam (`src/core/config/compose-overrides.js`) enforcing OCP growth gate, specificity ladder, loud equal-specificity collision (`OVR-002`), zero-leak parent->child scoping, `deepFreeze`, stale-override warnings (`OVR-004`), and secret rejection (`OVR-005`) (`docs/architecture/plugin-architecture.md`).
- **DD-25:** Multi-runtime TypeScript checker & config support (`src/core/checkers/ts-loader.js`) working seamlessly across Bun, Node 22.6+, and Node 18–22.5 inside main thread, `worker_threads`, and `child_process`.
- **DD-26:** Canonical result `schemaVersion: 3` adding `warnings[]`, `summary.warnings`, `tree[].language`, and structured error/warning payloads.
