# TypeScript 7 (`tsgo`) Full-Library Refactor & Three-Tier Typing (`@typing`)

## 1. Full Codebase Transformation to TypeScript 7
Every module in `src/` has been converted from JavaScript to strict, erasable TypeScript 7 (`src/**/*.ts`) targeting `dist/` with full `.d.ts` declaration emit:
- **Zero `any`** across the entire codebase (`noExplicitAny: "error"`).
- **Zero TypeScript `enum`** declarations (`erasableSyntaxOnly: true` — compatible with TypeScript 7 `tsgo`, Node.js 22+ native type stripping, and Bun native execution).
- **Exhaustive Tagged Unions:** `FileSnapshot`, `ExecutionUnit`, `RunEvent`, `Result<T, E>`, `ParameterDefinition`, `ParentToWorkerMessage`, `WorkerToParentMessage`, and `CliCommand` switches guarded by `assertNever(x)`.

## 2. Three-Tier Type System (`src/types/`)
Implemented strictly per `docs/architecture/typing-architecture.md`:
- **Tier 1 — `src/types/primitives/`:** The ONLY place raw types (`string`, `number`, `boolean`, `unknown`) appear (`PlainString`, `LowercaseString`, `NonEmptyString`, `FiniteNumber`, `IntNumber`, `NonNegativeIntNumber`, `PositiveIntNumber`, `JsonValue`, `Brand<N>`, `assertNever`).
- **Tier 2 — `src/types/brands/`:** Domain meanings built strictly from Tier 1 (`CheckerName`, `RootCheckerName`, `TargetName`, `RelativePosixPath`, `AbsolutePath`, `LineNumber`, `ColumnNumber`, `WorkerCount`, `DurationMs`, `ErrorCode`, `SecretValue`, plus all closed literal sets).
- **Tier 3 — `src/types/shapes/`:** Composed records, variants (`ChekrConfig` Raw / `RunOptionsPatch` Patch / `ResolvedRunConfig` Resolved), and tagged unions built strictly from Tier 2 & Tier 3 without ever skipping into Tier 1.
- **Compile-Time Negative Tests (`src/types/negative-tests.ts`):** `@ts-expect-error` assertions proving wrong-case literals, raw primitives, invalid modes, swapped `CheckerName`/`TargetName` or `LineNumber`/`WorkerCount`, and invalid `FileSnapshot` narrowing fail compilation under `tsgo --noEmit`.

## 3. Correlated Parameter Inference for TS Checkers
`defineChecker` now infers exact `params` and `prepared` types automatically:

```ts
import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "max-lines",
  description: "Enforce maximum line count per file",
  parameters: {
    limit: { type: "number", default: 300 },
    strict: { type: "boolean", default: false },
  },
  run({ files, params }) {
    // params.limit is automatically typed as FiniteNumber (usable as number)!
    // params.strict is automatically typed as boolean!
    const issues = [];
    for (const file of files) {
      if (file.status !== "present") continue; // narrows file.text from string | null to string!
      const count = file.text.split("\n").length;
      if (count > params.limit) {
        issues.push({
          issueId: "max-lines",
          rule: "max-lines",
          message: `File has ${count} lines (limit ${params.limit})`,
          severity: params.strict ? "error" : "warning",
          occurrences: [{ file: file.path }],
        });
      }
    }
    return { issues };
  },
});
```

## 4. Root Bootstrapper (`init.js`)
Run `bun init.js` (or `node init.js`) in your package root to generate/merge:
- `tsconfig.json` & `tsconfig.typecheck.json` (TypeScript 7 `tsgo` strict flags)
- `package.json` (`@chekr/cli` ESM exports, `dist/bin.js`, `tsgo` scripts)
- `biome.json` (TypeScript formatting + `noExplicitAny`)
- `vitest.config.ts` & `.gitignore`
