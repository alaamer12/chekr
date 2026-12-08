# Typing Architecture — Three-Tier TypeScript 7 System (`@typing`)

> **Scope:** Three-tier type-hinting architecture (`primitives/` -> `brands/` -> `shapes/`), compiler-first rejection ladder, weak-type hole prevention, negative compile-time tests, and TypeScript 7 (`tsgo`) compiler configuration for `@chekr/cli`.
> **Terminology:** "Tier" means type-system tiers only (Tier 1 primitives, Tier 2 brands, Tier 3 shapes) — never architecture layers.

---

## 1. The Three-Tier Law

```text
src/types/
├── primitives/               # Tier 1 — ONLY place raw types (string, number, boolean, unknown) are named
│   ├── brand.ts              # Set-shaped phantom Brand<N> marker + assertNever exhaustiveness guard
│   ├── string.ts             # PlainString, LowercaseString, UppercaseString, NonEmptyString + creation points
│   ├── number.ts             # PlainNumber, FiniteNumber, IntNumber, NonNegativeIntNumber, PositiveIntNumber
│   ├── boolean.ts            # PlainBoolean
│   ├── json.ts               # UnknownInput, OpaqueRecord, JsonPrimitive, JsonArray, JsonObject, JsonValue
│   └── index.ts
├── brands/                   # Tier 2 — domain meanings built ONLY from Tier 1
│   ├── modes.ts              # Closed sets (literal unions + const tuples; zero TS enums)
│   ├── identifiers.ts        # CheckerName, RootCheckerName, TargetName, RuleName, CanonicalIssueId, SourceHash...
│   ├── paths.ts              # AbsolutePath, RelativePosixPath, ModuleSpecifier, GlobPattern, IgnoreMarker
│   ├── metrics.ts            # LineNumber, ColumnNumber, DurationMs, WorkerCount, ConcurrencySetting, WorkerId
│   ├── errors.ts             # ErrorDomainPrefix, ErrorCode, ErrorOrigin, ErrorCategory, ExitCode, SecretValue
│   ├── bags.ts               # Domain bags & flags (ParameterValue, MetadataBag, StatsBag, FeatureFlag...)
│   └── index.ts
├── shapes/                   # Tier 3 — records, variants & tagged unions built ONLY from Tier 2 & Tier 3
│   ├── errors.ts             # Result<T, E>, ChekrErrorInit, SerializedError, ChekrWarning, ErrorCatalogEntry
│   ├── parameters.ts         # Discriminated ParameterDefinition + InferParameters<TDefs> correlated type
│   ├── checker.ts            # FileSnapshot (tagged union), CheckerDescriptor, ExecutionUnit (tagged union)...
│   ├── config.ts             # Raw (ChekrConfig), Patch (RunOptionsPatch), Resolved (ResolvedRunConfig)
│   ├── result.ts             # RunResult, RunSummary, ExecutionTreeNode, RunEvent (tagged union), CliOutcome
│   └── index.ts
├── negative-tests.ts         # @ts-expect-error compile-time proofs verified by tsgo --noEmit
└── index.ts
```

### Enforced Invariants

1. **Raw types confined to Tier 1:** `src/types/brands/` and `src/types/shapes/` never name raw `string`, `number`, or `boolean` directly.
2. **Strict tier import direction:** Shapes import ONLY from `../brands/` or `./`; brands import ONLY from `../primitives/` or `./`. No tier skipping.
3. **Set-shaped Brand Marker:** `Brand<Name>` uses `{ readonly [brandTag]: { readonly [K in Name]: true } }` so stacked brands (`RootCheckerName = CheckerName & Brand<"RootCheckerName">`) merge cleanly without collapsing to `never`.
4. **Literal-vs-Enum Tie-Breaker:** Every closed set uses a `const ... = [...] as const` tuple + derived literal union (`TargetMode`, `IsolationMode`, `FamilyType`, `Severity`, `OutputFormat`, `CliCommand`). Zero TypeScript `enum` declarations anywhere (`erasableSyntaxOnly: true`).
5. **Zero Weak-Type Holes:** Zero `any` (`noExplicitAny: "error"`), zero bare containers, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`, `assertNever(x)` on closed switches, and named domain bags instead of anonymous `Record<string, unknown>`.
6. **Three Variants for Configuration:** `ChekrConfig` (Raw) → `RunOptionsPatch` (Patch) → `ResolvedRunConfig` (Resolved, deeply frozen). Only `ResolvedRunConfig` circulates inside `src/core/`.
7. **Correlated Parameter Inference:** `defineChecker` uses generic `InferParameters<TDefs>` so `run({ params })` automatically types every declared parameter without casts.

---

## 2. Type Catalog (Single Source of Truth)

| Name | Tier | Built From | Creation Point | Policy | Used By |
|---|---|---|---|---|---|
| `NonEmptyString` | 1 | `PlainString` | `toNonEmptyString` / `isNonEmptyString` | reject | all Tier 2 string brands |
| `LowercaseString` | 1 | `Lowercase<string>` (Rung 1 built-in) | `toLowercaseString` | normalize | string refinements |
| `FiniteNumber` | 1 | `PlainNumber` | `toFiniteNumber` / `isFiniteNumber` | reject | parameters, progress |
| `IntNumber` | 1 | `FiniteNumber` | `toIntNumber` | reject | metrics chain |
| `NonNegativeIntNumber` | 1 | `IntNumber` | `toNonNegativeIntNumber` | reject | `DurationMs`, `FileCount`, `WorkerId` |
| `PositiveIntNumber` | 1 | `NonNegativeIntNumber` | `toPositiveIntNumber` | reject | `LineNumber`, `ColumnNumber`, `WorkerCount` |
| `JsonValue` / `JsonObject` | 1 | `JsonPrimitive` | `isJsonValue` / `cloneJsonValue` | reject | metadata, stats, JSON params |
| `CheckerName` | 2 | `NonEmptyString` | `toCheckerName` | reject | `CheckerDescriptor`, `CanonicalIssue`, `CheckerSummary` |
| `RootCheckerName` | 2 | `CheckerName` | `toRootCheckerName` (no `/`) | reject | `FamilyTreeMeta`, `ExecutionUnit`, `config.checkers` |
| `TargetName` | 2 | `NonEmptyString` | `toTargetName` | reject | `CheckerRegistration`, `ResolvedCheckerEntry` |
| `RelativePosixPath` | 2 | `NonEmptyString` | `normalizeRelativePath` / `toRelativePosixPath` | normalize then reject | `FileSnapshot`, `Occurrence` |
| `AbsolutePath` | 2 | `NonEmptyString` | `toAbsolutePath` | reject | `cwd`, `ModuleGraphFile`, `loadChecker` |
| `WorkerCount` | 2 | `PositiveIntNumber` | `toWorkerCount` / `resolveConcurrency` | reject | `ConcurrencySetting`, `ResolvedRunConfig` |
| `LineNumber` / `ColumnNumber` | 2 | `PositiveIntNumber` | `toLineNumber` / `toColumnNumber` | reject | `Occurrence`, `Diagnostic`, `ChekrWarning` |
| `ErrorCode` | 2 | `` `${ErrorDomainPrefix}-${number}` `` | `toErrorCode` / `isErrorCode` | reject | `ChekrError`, `SerializedError`, `ChekrWarning` |
| `SecretValue` | 2 | `PlainString` | rejected at override boundary (`OVR-005`) | reject | secret leakage prevention |
| `TargetMode`, `IsolationMode`, `FamilyType`, `Severity`, `OutputFormat`, `RunStatus`, `CheckerStatus` | 2 | closed literal unions (Rung 2) | `isTargetMode`, `isIsolationMode`, etc. | reject | contracts, config, model, reporters |
| `FileSnapshot` | 3 | tagged union (`present` \| `deleted` \| `unreadable`) | `createSnapshotReader` | boundary check | `CheckerRunInput`, `applySuppression` |
| `ExecutionUnit` | 3 | tagged union (`single` \| `relationship`) | `resolveRunConfig` | boundary check | `executeCheckers`, `ExecutionPool` |
| `RunEvent` | 3 | tagged union (`run-start` \| `checker-start` \| ...) | `engine.ts`, `run-unit.ts` | internal | `createLiveRenderer` |
| `Result<T, E>` | 3 | tagged union (`ok: true` \| `ok: false`) | `ok()` / `err()` | carrier | error subsystem |
| `ChekrConfig` / `RunOptionsPatch` / `ResolvedRunConfig` | 3 | Tier 2 brands & Tier 3 shapes | `defineConfig` / `resolveRunConfig` | boundary check | public API & core engine |

---

## 3. TypeScript 7 (`tsgo`) Compiler Flags (`tsconfig.json`)

The committed `tsconfig.json` enables:
- `"strict": true`
- `"noUncheckedIndexedAccess": true`
- `"exactOptionalPropertyTypes": true`
- `"noImplicitOverride": true`
- `"noPropertyAccessFromIndexSignature": true`
- `"erasableSyntaxOnly": true` (guarantees native Node 22+ & Bun execution with zero enum/namespace transforms)
- `"verbatimModuleSyntax": true`
- `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"target": "ES2023"`
- `"declaration": true`, `"declarationMap": true`, `"sourceMap": true`

Negative compile-time tests live in `src/types/negative-tests.ts` and are executed by `bun run typecheck` (`tsgo -p tsconfig.typecheck.json --noEmit`).
