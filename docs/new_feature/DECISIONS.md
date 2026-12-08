# Architectural Decision Records (vNext+ / v4)

- **DD-17..DD-22:** Leading JSDoc extraction, `group` vs `relationship` families, zero-config hybrid pool, worker snapshot caching, real-time `stderr` live tree & code frames, stdlib execution core.
- **DD-23:** Model C Three-Contract error & warning architecture (`src/errors/`).
- **DD-24:** Single closed override composition seam (`src/core/config/compose-overrides.ts`).
- **DD-25:** Multi-runtime TypeScript checker & config support (`src/core/checkers/ts-loader.ts`).
- **DD-26:** Canonical result `schemaVersion: 3`.
- **DD-27:** Full library migration to TypeScript 7 (`tsgo`) with `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `erasableSyntaxOnly` (zero `any`, zero `enum`).
- **DD-28:** Three-Tier Type System (`src/types/{primitives,brands,shapes}`) + `@ts-expect-error` negative tests.
- **DD-29:** Correlated generic `InferParameters<TDefs>` on `defineChecker`.
- **DD-30:** Idempotent root bootstrapper (`init.js`) for root `tsconfig.json`, `package.json`, `biome.json`, `vitest.config.ts`, and `.gitignore`.
