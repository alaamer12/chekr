# Contributing

## Root Setup

The toolchain files (`tsconfig.json`, `tsconfig.typecheck.json`, `biome.json`, `vitest.config.ts`, `.gitignore`) are committed. Install dependencies once:

```bash
bun install
```

Consumer projects bootstrap CHEKR config and a starter checker with `bunx chekr init` (add `--ts` for TypeScript).

## Commands

| Command | Purpose |
|---|---|
| `bun run build` | Compile `src/**/*.ts` -> `dist/` with `.d.ts` declarations via TypeScript 7 (`tsgo`) |
| `bun run typecheck` | Run strict TypeScript 7 typechecking including `src/types/negative-tests.ts` |
| `bun run lint` | Run Biome across `src/`, `tests/`, `examples/` with `--error-on-warnings` (zero warnings tolerated; enforces `noExplicitAny`, `useImportType`) |
| `bun run lint:fix` | Apply Biome fixes |
| `bun run test:all` | Run the Vitest suite (`tests/unit/` + `tests/integration/`) |
| `bun run verify` | Lint, typecheck, build, and tests — the local gate; must exit 0 |

## Architecture & Binding Specifications

- [Typing architecture](architecture/typing-architecture.md)
- [Error architecture](architecture/error-architecture.md)
- [Plugin & override architecture](architecture/plugin-architecture.md)
- [Internal architecture](internal/ARCHITECTURE.md)

Strict dependency direction:

```text
cli/commands -> core, model, reporters, contracts, errors, types
core         -> contracts, model, errors, types
reporters    -> model, types
contracts    -> errors, types
model        -> types (leaf)
errors       -> types (leaf)
types        -> stdlib only (primitives -> brands -> shapes)
```

Never introduce `any`, TypeScript `enum`, raw-type annotations in `brands/` or `shapes/`, or bypass `composeLayeredOverrides` or `src/errors/catalog.ts`.
