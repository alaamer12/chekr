# Implementation & Quickstart Guide (TypeScript 7 / v4)

## 1. Extract & Bootstrap Root Files

1. Extract `src-ts7.zip` into your package root (replaces `src/` with full TypeScript 7 sources).
2. Extract `docs-ts7.zip` into your repository root (updates `docs/` including `docs/architecture/typing-architecture.md`).
3. Place `init.js` in your package root and run it:
   ```bash
   bun init.js           # or: node init.js
   # Preview first with: bun init.js --dry-run
   # Overwrite existing configs with: bun init.js --force
   ```

## 2. Install & Verify with TypeScript 7 (`tsgo`)

```bash
bun install
bun run typecheck       # runs tsgo -p tsconfig.typecheck.json --noEmit (includes negative-tests.ts!)
bun run build           # compiles src/**/*.ts -> dist/**/*.js + dist/**/*.d.ts
bun run lint            # Biome strict lint (noExplicitAny, useImportType)
bun run test:all        # Vitest suite
```

## 3. Smoke-Test TypeScript Checkers

```bash
bun ./dist/bin.js init --ts
bun ./dist/bin.js list
bun ./dist/bin.js validate
bun ./dist/bin.js run --progress
bun ./dist/bin.js run --format agent
```
