# CHEKR vNext+ Architecture

**Status:** Implemented contract baseline (vNext+ parallel runner, structured errors/warnings, plugin override seam, and JS/TS checker support)

**Runtime:** Node.js 18+ ESM & Bun

**Package:** `@chekr/cli`

## 1. Layer Boundaries

```text
cli/commands -> core, model, reporters, errors
core         -> contracts, model, errors
reporters    -> model
contracts    -> errors (leaf)
model        -> stdlib only
errors       -> stdlib only
```

## 2. Subsystems

- **Error & Warning Subsystem (`src/errors/`):** Model C (Throw / Result / Neither), segregated 4-part payload (`code`, `internalMessage`, `externalMessage`, `fixMessage`), `internal` vs `external` origin, secret redaction, `--debug` gate, and 32-code `ERROR_CATALOG`. See `docs/architecture/error-architecture.md`.
- **Override Composition Seam (`src/core/config/compose-overrides.js`):** Single closed seam enforcing specificity ladder (`0..6`), equal-specificity collision errors (`OVR-002`), zero-leak parent->child key filtering (`scopeParentLayerToChild`), `deepFreeze`, stale-override warnings (`OVR-004`), and secret rejection (`OVR-005`). See `docs/architecture/plugin-architecture.md`.
- **JS & TS Checker/Config Loader (`src/core/checkers/ts-loader.js`, `load-checker.js`, `load-config.js`):** Auto-detects `chekr.config.js` / `chekr.config.ts`, resolves `.js`/`.mjs`/`.ts`/`.mts` & `index.{js,ts}` & `.js`->`.ts` imports, runs natively on Bun, uses Node 22.6+ `stripTypeScriptTypes` or Node 18–22.5 erasable stripper with `.chekr-cache/ts/<hash>/` mirrors for worker/subprocess execution.
- **Parallel Pool & Reporting (`src/core/workers/*`, `src/cli/live-renderer.js`, `src/reporters/*`):** Hybrid `worker_threads` (default) / `child_process` / `inline` pool with worker-local target snapshot caching, real-time `stderr` ANSI progress tree, `schemaVersion: 3` agent JSON, and code-frame terminal reports.
