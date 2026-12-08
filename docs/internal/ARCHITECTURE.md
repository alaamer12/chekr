# CHEKR TypeScript 7 Architecture

**Status:** Implemented TypeScript 7 (`tsgo`) contract baseline with three-tier typing (`@typing`), structured errors/warnings (`@architecture error`), override composition seam (`@architecture plugin`), and JS/TS checker support.

**Runtime:** Node.js 22.18+ ESM & Bun

**Compiler:** TypeScript 7 (`@typescript/native-preview` / `tsgo`, `erasableSyntaxOnly: true`, `strict: true`)

**Package:** `@chekr/cli`

## 1. Package & Layer Boundaries

```text
src/
  bin.ts                     # CLI executable entry -> dist/bin.js
  index.ts                   # Public library exports (defineConfig, defineChecker, run, ChekrError, types)
  types/                     # Three-tier type system (stdlib-only leaf)
    primitives/              # Tier 1: raw types confined here
    brands/                  # Tier 2: domain brands & closed literal sets
    shapes/                  # Tier 3: records, variants, tagged unions
    negative-tests.ts        # Compile-time @ts-expect-error proofs
  errors/                    # Model C error & warning leaf (imports types only)
  contracts/                 # defineConfig, defineChecker (with InferParameters), parameters
  model/                     # Normalization, aggregation, grouping, suppression, summary
  core/
    cache/                   # Checker-scoped cache (CAC-001 warning on I/O error)
    checkers/                # docstring.ts, ts-loader.ts, load-checker.ts
    concurrency/             # limit.ts (bounded concurrency limiter)
    config/                  # compose-overrides.ts, load-config.ts, resolve-run-config.ts
    targets/                 # glob.ts, filesystem.ts, git.ts, snapshots.ts, resolve-targets.ts
    workers/                 # messages.ts, run-unit.ts, worker-entry.ts, process-entry.ts, pool.ts
    execute.ts
    engine.ts
    package-version.ts
  reporters/                 # agent-json.ts (schemaVersion: 3), terminal.ts (code frames + ERRORS/WARNINGS)
  cli/                       # parse-argv.ts, help.ts, errors.ts, checkers.ts, run-options.ts, live-renderer.ts, execute.ts
  commands/                  # init.ts (--ts), list.ts, validate.ts, run.ts
```

Dependency direction:

```text
cli/commands -> core, model, reporters, contracts, errors, types
core         -> contracts, model, errors, types
reporters    -> model, types
contracts    -> errors, types
model        -> types
errors       -> types
types        -> stdlib only (Tier 1 -> Tier 2 -> Tier 3)
```

## 2. Subpath Exports (`package.json`)

- `@chekr/cli`: `defineConfig`, `defineChecker`, `run`, `ChekrError`, `ERROR_CATALOG`, `isChekrError`, and all public types.
- `@chekr/cli/contracts`: `defineChecker`, `defineConfig`, parameter helpers.
- `@chekr/cli/reporters`: `formatAgentJson`, `renderTerminal`.
- `@chekr/cli/errors`: `ChekrError`, `createWarning`, `ok`, `err`, `ERROR_CATALOG`, domain factories.
- `@chekr/cli/types`: Full three-tier types (`primitives`, `brands`, `shapes`).
