# CHEKR documentation

## User guides

| Guide | Purpose |
|---|---|
| [Configuration](CONFIG.md) | `chekr.config.ts` / `chekr.config.js`, targets, parent/child families, layered overrides, concurrency, isolation, and grouping |
| [CLI reference](CLI.md) | Commands (`run`, `list`, `validate`, `init --ts`), flags (`--debug`), live stderr progress, terminal/agent output, and exit codes |
| [Checker authoring](RULE_AUTHORING.md) | `defineChecker` in TypeScript & JavaScript with automatic parameter inference, module docstrings, `group` vs `relationship` families |
| [Contributing](CONTRIBUTING.md) | Repo setup, TypeScript 7 (`tsgo`) build & typecheck, architecture rules, and packaging |
| [Benchmarks](BENCHMARKS.md) | Measured cold/warm run times across V1 → V2 → V2.1, workload shapes, and reproduction via `scripts/bench.mjs` |

## Architecture & internal specifications

| Document | Purpose |
|---|---|
| [Typing architecture](architecture/typing-architecture.md) | Three-tier TypeScript 7 system (`primitives` -> `brands` -> `shapes`), type catalog, compiler-first ladder, and negative tests |
| [Error architecture](architecture/error-architecture.md) | Binding Three-Contract error & warning model, 4-part segregated payloads, zero-leakage gate, and `{DOMAIN}-{NNN}` registry |
| [Plugin & override architecture](architecture/plugin-architecture.md) | Binding OCP growth gate, specificity ladder, field-ownership collision detection, scope seam, and secret rejection |
| [Testing architecture](architecture/testing-architecture.md) | Test lanes, `tests/` layout, fixtures & support vocabulary, determinism contract, and conformance tests |
| [Gates architecture](architecture/gates-architecture.md) | Enforcement ladder, gate register, zero-warning policy, suppressions/exceptions, and the agent completion contract |
| [Internal architecture](internal/ARCHITECTURE.md) | Authoritative TypeScript 7 package layout, layer boundaries, JS/TS loader, parallel execution, and reporting model |
| [Design decisions](internal/DECISIONS.md) | Numbered design decisions (`DD-01` through `DD-30`) |
