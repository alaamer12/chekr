# CHEKR documentation

## User guides

| Guide | Purpose |
|---|---|
| [Configuration](CONFIG.md) | `chekr.config.js` / `chekr.config.ts`, targets, parent/child families, layered overrides, concurrency, isolation, and grouping |
| [CLI reference](CLI.md) | Commands (`run`, `list`, `validate`, `init --ts`), flags (`--debug`), live stderr progress, terminal/agent output, and exit codes |
| [Checker authoring](RULE_AUTHORING.md) | `defineChecker` in JS & TS, module docstrings, `group` vs `relationship` families, lifecycle, issues, suppression, and caching |
| [Contributing](CONTRIBUTING.md) | Development commands, architecture rules, testing, and packaging |

## Architecture & internal specifications

| Document | Purpose |
|---|---|
| [Error architecture](architecture/error-architecture.md) | Binding Three-Contract error & warning model, 4-part segregated payloads, zero-leakage gate, and `{DOMAIN}-{NNN}` registry |
| [Plugin & override architecture](architecture/plugin-architecture.md) | Binding OCP growth gate, specificity ladder, field-ownership collision detection, scope seam, and secret rejection |
| [Internal architecture](internal/ARCHITECTURE.md) | Authoritative vNext+ package, contract, JS/TS loader, parallel execution, result, and reporting model |
| [Design decisions](internal/DECISIONS.md) | Numbered design decisions (`DD-01` through `DD-26`) |

Start with the [project README](../README.md) or the [minimal example](../examples/minimal/).
