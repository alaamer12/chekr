# `@conform` Documentation & Code Audit — v3 Verification

| Row | Concern | Participating Files | Status |
|---|---|---|---|
| **M-01** | `defineChecker` contract & JS/TS docstrings | `define-checker.js`, `docstring.js`, `load-checker.js`, `RULE_AUTHORING.md` | **Aligned** |
| **M-02** | CLI flags (`--config`, `--ts`, `--debug`, `--checker`, `--concurrency`, `--isolation`) | `parse-argv.js`, `help.js`, `init.js`, `CLI.md` | **Aligned** |
| **M-03** | Real-time `stderr` progress & `stdout` purity | `live-renderer.js`, `run-options.js`, `execute.js`, `run.js`, `CLI.md` | **Aligned** |
| **M-04** | Cache namespace inputs & best-effort `CAC-001` warning | `checker-cache.js`, `load-checker.js`, `RULE_AUTHORING.md`, `error-architecture.md` | **Aligned** |
| **M-05** | Suppression comment syntax, parent selectors & `SUP-101..105` warnings | `suppression-directives.js`, `suppression.js`, `RULE_AUTHORING.md`, `error-architecture.md` | **Aligned** |
| **M-06** | Parallel execution (`group` vs `relationship`, hybrid pool) | `resolve-run-config.js`, `execute.js`, `workers/*`, `CONFIG.md`, `ARCHITECTURE.md` | **Aligned** |
| **M-07** | Declaration order & `include: []` semantics | `checkers.js`, `glob.js`, `filesystem.js`, `CLI.md`, `CONFIG.md` | **Aligned** |
| **M-08** | Error & Warning Model C, 4-part payload, origin & redaction | `src/errors/*`, `cli/errors.js`, `reporters/*`, `docs/architecture/error-architecture.md` | **Aligned** |
| **M-09** | Override composition seam, specificity, `OVR-002`/`OVR-004`/`OVR-005` | `compose-overrides.js`, `resolve-run-config.js`, `cli/checkers.js`, `docs/architecture/plugin-architecture.md` | **Aligned** |
| **M-10** | TypeScript checker & config loading across runtimes & workers | `ts-loader.js`, `load-checker.js`, `load-config.js`, `init.js`, `RULE_AUTHORING.md`, `CONFIG.md` | **Aligned** |
