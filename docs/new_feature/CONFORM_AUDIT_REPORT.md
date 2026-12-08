# `@conform` Documentation & Code Audit — v4 (TypeScript 7) Verification

| Row | Concern | Participating Files | Status |
|---|---|---|---|
| **M-01** | `defineChecker` contract, correlated inference & JS/TS docstrings | `define-checker.ts`, `parameters.ts`, `docstring.ts`, `load-checker.ts`, `RULE_AUTHORING.md` | **Aligned** |
| **M-02** | CLI flags (`--config`, `--ts`, `--debug`, `--checker`, `--concurrency`, `--isolation`) | `parse-argv.ts`, `help.ts`, `init.ts`, `CLI.md` | **Aligned** |
| **M-03** | Real-time `stderr` progress & `stdout` purity | `live-renderer.ts`, `run-options.ts`, `execute.ts`, `run.ts`, `CLI.md` | **Aligned** |
| **M-04** | Cache namespace inputs & best-effort `CAC-001` warning | `checker-cache.ts`, `load-checker.ts`, `RULE_AUTHORING.md`, `error-architecture.md` | **Aligned** |
| **M-05** | Suppression comment syntax, parent selectors & `SUP-101..105` warnings | `suppression-directives.ts`, `suppression.ts`, `RULE_AUTHORING.md`, `error-architecture.md` | **Aligned** |
| **M-06** | Parallel execution (`group` vs `relationship`, hybrid pool) | `resolve-run-config.ts`, `execute.ts`, `workers/*`, `CONFIG.md`, `ARCHITECTURE.md` | **Aligned** |
| **M-07** | Declaration order & `include: []` semantics | `checkers.ts`, `glob.ts`, `filesystem.ts`, `CLI.md`, `CONFIG.md` | **Aligned** |
| **M-08** | Error & Warning Model C, 4-part payload, origin & redaction | `src/errors/*`, `cli/errors.ts`, `reporters/*`, `docs/architecture/error-architecture.md` | **Aligned** |
| **M-09** | Override composition seam, specificity, `OVR-002`/`OVR-004`/`OVR-005` | `compose-overrides.ts`, `resolve-run-config.ts`, `cli/checkers.ts`, `docs/architecture/plugin-architecture.md` | **Aligned** |
| **M-10** | TypeScript checker & config loading across runtimes & workers | `ts-loader.ts`, `load-checker.ts`, `load-config.ts`, `init.ts`, `RULE_AUTHORING.md`, `CONFIG.md` | **Aligned** |
| **M-11** | Three-Tier Type System (zero raw types in brands/shapes, zero `any`, zero `enum`) | `src/types/{primitives,brands,shapes}/*`, `negative-tests.ts`, `typing-architecture.md` | **Aligned** |
| **M-12** | Root TypeScript 7 build/typecheck/lint bootstrap (`init.js`) | `init.js`, `docs/CONTRIBUTING.md`, `docs/internal/ARCHITECTURE.md` | **Aligned** |
