# Implementation & Handoff Guide (v3)

## New Files Added in v3
- `src/errors/core.js`, `src/errors/catalog.js`, `src/errors/index.js` — `@architecture error` subsystem.
- `src/core/config/compose-overrides.js` — `@architecture plugin` single override seam.
- `src/core/checkers/ts-loader.js` — Multi-runtime TypeScript loader & `.chekr-cache/ts/` mirror.
- `docs/architecture/error-architecture.md` — Binding Error & Warning Architecture specification.
- `docs/architecture/plugin-architecture.md` — Binding Plugin & Override Composition Architecture specification.

## Local Verification Steps
1. Extract `src-v3.zip` -> `packages/cli/src/` and `docs-v3.zip` -> `docs/`.
2. Smoke-test TypeScript scaffolding & execution:
   ```bash
   chekr init --ts && chekr list && chekr validate && chekr run --progress
   ```
3. Verify loud override collision (`OVR-002`):
   ```bash
   chekr run --param example.foo=1 --param example.foo=2
   ```
4. Run full repository verification:
   ```bash
   bun run lint:fix && bun run lint && bun run test:all && bun run verify
   ```
