# CHEKR vNext+ (v4) Requirements Specification

- **FR-01 (Module Docstrings):** Auto-extract leading `/** ... */` JSDoc from `.js` and `.ts` checkers.
- **FR-02 (Hierarchical Families):** `children` + `familyType` (`group` parallel vs `relationship` sequential shared-`prepare`).
- **FR-03 (Parallel Execution):** Zero-config `concurrency: "auto"` + `isolation: "worker"` with `process`/`inline`, worker target caching, 64-concurrent I/O, deterministic reassembly.
- **FR-04 (Live Tree & Code Frames):** Real-time `stderr` tree, summary box, Execution Tree (`[js]`/`[ts]`), code frames, `ERRORS`, `WARNINGS`, pure `agent` JSON (`schemaVersion: 3`).
- **FR-05 (Error & Warning Architecture):** Model C, segregated 4-part payload, `internal`/`external` origin, `--debug` gate, secret redaction, 32-code catalog.
- **FR-06 (Override Integrity):** Single seam `composeLayeredOverrides`, specificity ladder, `OVR-002` loud collisions, zero-leak scoping, `deepFreeze`, `OVR-004` stale warnings, `OVR-005` secret guard.
- **FR-07 (TypeScript Checker Scripts & Configs):** `.ts`/`.mts` checkers, `index.ts` dirs, `chekr.config.ts`, `chekr init --ts` across Bun & Node 18+.
- **FR-08 (Full TypeScript 7 Library + Three-Tier Typing):** Full `src/**/*.ts` conversion under TypeScript 7 (`tsgo`, `strict`, `erasableSyntaxOnly`), `src/types/{primitives,brands,shapes}` three-tier architecture, negative type tests, correlated `defineChecker` parameter inference, and `init.js` root setup script.
