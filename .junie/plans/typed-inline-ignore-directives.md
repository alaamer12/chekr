---
sessionId: session-260710-192228-15a0
---

# Requirements

### Overview & Goals
Build a safe, parser-backed ignore subsystem that treats comments as metadata rather than removing findings from the scan. Matching findings are recorded as suppressed and shown in a dedicated safe section; ordinary violations remain unchanged.

### Scope
#### In scope
- Canonical typed inline syntax `// @chekr-ignore <target[, target...]>` for JavaScript, TypeScript, JSX, and TSX.
- One-based step numbers, stable step IDs, `all`, comma-separated targets, deduplication, and optional warning-only tolerance for whitespace-separated targets.
- Same-line and leading-comment/node scope, deterministic stacked directives, explicit file directives, and no implicit continuation across physical lines.
- Backward-compatible block directives with parser-accurate locations and one deprecation diagnostic per valid directive occurrence.
- Strict parsing, target resolution against the loaded step registry, malformed/unknown/unused diagnostics, and machine-readable diagnostic codes.
- CLI/config path and glob ignores with parity between config fields and command-line flags, including per-step targeting.
- Suppressed-finding reporting, ignored-file reporting, cache invalidation when source comments/config change, and documentation/types.

#### Out of scope
- Treating arbitrary comments, strings, templates, regex literals, JSX text, or documentation text as directives.
- Implicit multiline continuation, speculative language parsing, or silent normalization of unsupported separators.
- Immediate removal of block syntax or a broad auto-fixer for ambiguous directives.

### Functional Requirements
- A same-line directive applies only to findings on that source line; a leading directive stack applies to the next relevant AST node and its contained findings, with a documented maximum boundary.
- `// @chekr-ignore-file ...` is the only file-level syntax; ordinary `@chekr-ignore` never becomes file-level by position alone.
- Consecutive valid directives union their targets. The stack ends at the next relevant code node, more than one blank line, an unrelated declaration boundary, or EOF; ordinary comments may remain in the same leading-comment group.
- Block comments are valid only when their extracted payload matches the grammar. Multiple valid directives in one block stack and produce one deprecation diagnostic per extracted directive; prose-only mentions do nothing.
- Missing targets, invalid numbers, empty comma entries, unsupported separators, repeated directive names, case mistakes, and ambiguous whitespace forms produce stable diagnostics and never broaden suppression. Valid targets in a mixed directive still apply.
- `all` makes other targets redundant after normalization. IDs are lowercase, case-sensitive, namespaced IDs are allowed, and numbers are one-based and compatibility-oriented rather than stable API identifiers.
- Suppression does not skip scanning: every check runs normally, matching findings are marked `suppressed` with directive provenance, and nonmatching findings are emitted normally. A suppressed finding is shown in the safe section and excluded from failure status.
- File/glob ignores skip or mark files according to explicit CLI/config policy, report which paths were ignored, and never masquerade as clean findings. CLI options must express the same selectors and path patterns available in `chekr.config.js`.
- Deprecation warnings are configurable through an explicit warning policy, default on, and deduplicated by file, range, raw directive, and diagnostic code across one run, parallel steps, and cache replay.

# Technical Design

### Current Implementation
- `packages/cli/src/lib/utils/ignore-handler.js` currently parses Babel comment nodes but returns only partial directive metadata and a legacy `Set<number>`; its fallback scanner still uses substring matching and cannot provide AST scope, target resolution, or unused tracking.
- `packages/cli/src/lib/utils/index.js` exports the parser/matcher compatibility API, while rule authors may still call `buildIgnoredLines()` directly.
- `packages/cli/src/lib/core/runner.js` invokes checks per file, normalizes returned violations, and passes `ignoreMarker` in context; this is the correct engine boundary for centralized suppression and safe reporting.
- `packages/cli/src/lib/core/engine.js` aggregates step results, `violation.js` normalizes finding contracts, and reporter modules (`default.js`, `compact.js`, `json.js`) define output formats.
- `packages/cli/src/lib/core/cache.js` and `src/lib/core/git/diff-cache.js` cache step/file results, so directive metadata and ignore configuration must participate in cache identity.
- `loader.js`, `resolve-config.js`, `validate-config.js`, `argv/cli-to-config-patch.js`, and `types/` define step ordering, config validation, CLI conversion, and public contracts.

### Key Decisions
- Use a hybrid engine-owned pipeline: parse each source once per file, resolve against the fully loaded ordered step registry, associate scopes centrally, filter normalized findings centrally, and expose `buildIgnoredLines()` only as a backward-compatible rule utility.
- Use `@babel/parser` for JavaScript/TypeScript/JSX/TSX comment boundaries and locations. Do not infer directives from raw source text outside actual comment nodes; fail closed on unrecoverable syntax.
- Separate phases and contracts: `extractComments` → `parseDirectiveGrammar` → `resolveTargets` → `associateScopes` → `applySuppression` → `reportDiagnostics`. This prevents parser details, step registry lookup, and reporting policy from becoming one fragile helper.
- Use one-based step numbers from resolved pipeline order, recommend IDs for persistence, and preserve both ID/number provenance so aliases or ID-number duplicates can be normalized without losing author context.
- Treat suppression as an annotation, not deletion: retain `suppressedFindings`, `ignoredFiles`, and `activeViolations` in engine results and render them as safe/ignored sections.

### Proposed Changes
- Split the current utility into focused internal modules or clearly separated functions for Babel extraction, strict grammar parsing, source/node scope association, target resolution, and compatibility conversion; retain the public barrel exports.
- Define the grammar with comma as canonical separator, lowercase case-sensitive IDs (`[a-z][a-z0-9._:/-]*`), positive integers, `all`, and optional `-- reason` suffix. Accept every equivalent canonical spelling that differs only by legal comment placement, indentation, tabs/Unicode whitespace normalization, comma spacing, CRLF/LF, BOM, or line-ending position; reject colon/equal/parenthesis/bracket aliases and semicolon/pipe separators with diagnostics; do not support implicit continuation.
- Extract every valid directive from multiline block comments, marking `sourceType: "block"` and `deprecated: true`; do not classify prose as a directive. Emit one `CHEKR001` per extracted directive and include file/range/raw text/replacement.
- Associate same-line directives to the line's findings; associate leading stacks to the next AST node and descendants where the parser provides a stable node range. Define explicit boundaries and emit `CHEKR008` for ambiguous associations rather than guessing.
- Add `// @chekr-ignore-file` as a separate grammar and model. Keep file ignores distinct from path/glob ignores, and define precedence as file/path exclusion first, source directives during normal scan, then report filtering.
- Add registry-aware resolution after `loadChecks`/`resolveStepOrder`: unknown IDs, unavailable/disabled steps, out-of-range numbers, aliases, and duplicate plugin IDs become diagnostics; valid targets still work in mixed lists. Resolve `all` to a canonical broad target.
- Add suppression metadata to normalized violations without changing existing check return shapes, including directive ID, target, source location, and whether each target was used. Emit `CHEKR007` only after all relevant steps complete; never let the usage diagnostic suppress itself.
- Add config and CLI contracts for path/glob ignores, per-step targets, warning policy, unused-ignore policy, and reporting mode. Extend `cli-to-config-patch.js`, config defaults/validation, `types/chekr.config.d.ts`, and schema definitions so every config capability has an equivalent CLI representation.
- Extend reporters and engine result contracts so default/compact output shows ignored files and safe suppressed findings, JSON exposes machine-readable diagnostics and suppression provenance, and exit status depends only on unsuppressed violations.
- Include source content hash, directive parser version/config, path/glob ignore settings, and step registry identity in cache keys; invalidate cached results when comments or ignore policy change and deduplicate diagnostics on replay.
- Define a staged removal policy: retain block parsing during a documented deprecation window, optionally silence only `CHEKR001` through explicit config, then introduce a future strict mode/removal release rather than silently changing behavior.

### Data Models / Contracts
```ts
interface IgnoreDirective {
  id: string;
  sourceType: "inline" | "block" | "file";
  deprecated: boolean;
  location: { filePath: string; startLine: number; startColumn: number; endLine: number; endColumn: number };
  scope: { type: "same-line" | "next-node" | "node" | "file"; nodeId?: string };
  targets: Array<{ type: "all" | "step-id" | "step-number"; value?: string | number }>;
  resolvedStepIds: string[];
  invalidTargets: string[];
  duplicateTargets: string[];
  rawText: string;
  reason?: string;
}
interface IgnoreDiagnostic {
  code: "CHEKR001" | "CHEKR002" | "CHEKR003" | "CHEKR004" | "CHEKR005" | "CHEKR006" | "CHEKR007" | "CHEKR008" | "CHEKR009" | "CHEKR010";
  severity: "warning" | "info";
  message: string;
  location?: IgnoreDirective["location"];
  rawText?: string;
  suggestedReplacement?: string;
}
```
The engine result should distinguish `violations`, `suppressedFindings`, `ignoredFiles`, and `diagnostics`; existing public consumers retain compatible fields.

### Architecture Diagram
```mermaid
graph TD
  A[Source and paths] --> B[Parser adapter]
  B --> C[Strict directive model]
  C --> D[Step registry and scope resolver]
  D --> E[Normal rule execution]
  E --> F[Suppression and usage tracker]
  F --> G[Safe and violation reporters]
  C --> H[Diagnostics and cache key]
```

### File Structure
- Modify `packages/cli/src/lib/utils/ignore-handler.js` and `src/lib/utils/index.js` for compatibility and parser exports; add focused parser/resolver modules if separation improves testability.
- Modify `packages/cli/src/lib/core/runner.js`, `engine.js`, `violation.js`, and reporter files to apply annotations, collect usage, and render safe sections.
- Modify `loader.js`, config defaults/load/resolve/validate files, `argv/cli-to-config-patch.js`, and `commands/init.js` for step registry, path/glob ignore, warning, and reporting options.
- Modify `packages/cli/src/lib/core/cache.js` and `git/diff-cache.js` for comment/config-aware invalidation.
- Extend `packages/cli/__tests__/utils/ignore-handler.test.js`; add runner, reporter, CLI/config, cache, and integration fixtures under the established test directories.
- Update `types/chekr.config.d.ts`, `types/primitives.d.ts`, `types/schema.zod.js`, `README.md`, `docs/RULE_AUTHORING.md`, `docs/CONFIG.md`, CLI docs, and internal migration decisions.

### Risks
- AST node association is more reliable than lines but can be ambiguous for decorators, overloads, chained expressions, generated/minified code, and embedded languages; fail closed and diagnose ambiguity.
- Central filtering can alter legacy rule behavior; preserve utility wrappers and add compatibility tests before enabling engine filtering by default.
- Safe reporting and cache changes can accidentally alter exit status or replay stale suppressions; test result contracts and cache keys together.
- Babel remains language-specific; introduce an adapter interface and explicitly limit the initial supported file extensions rather than claiming universal comments.

# Testing

### Validation Approach
Use Vitest/Bun tests at utility, engine, reporter, CLI/config, cache, and end-to-end levels. Run typecheck and targeted Biome checks; record unrelated existing failures separately from directive regressions.

### Key Scenarios
- Parse real Babel comments only: strings, templates, regexes, JSX text/attributes, Markdown-like text, fixtures, and source maps never suppress.
- Validate exact grammar, comma canonicalization, reasons, IDs, numbers, `all`, mixed valid/invalid lists, duplicate normalization, and case sensitivity.
- Verify same-line, next-node, file, block, nested/container, decorator, overload, chained-expression, empty-statement, EOF, CRLF/BOM, minified, and parser-failure scope behavior.
- Verify stacked directives union targets, ordinary leading comments boundaries, duplicate diagnostics, and block directives' per-extracted-directive deprecation locations.
- Verify step registry resolution for enabled/disabled/renamed/removed/aliased/plugin/duplicate IDs and one-based number changes.
- Run checks normally and assert suppressed findings appear in safe output, unsuppressed findings fail, unused targets report accurately, and ignored paths/files are listed distinctly.
- Assert default, compact, and JSON reporters expose stable codes, locations, raw directives, suggestions, suppression provenance, and ignored files.
- Change only comments/config and verify cache invalidation; replay parallel/incremental runs and verify no duplicate diagnostics.

### Edge Cases
- Build a syntax matrix covering valid canonical forms: no-space comment markers, indentation, tabs, Unicode whitespace, comma/no-comma spacing, mixed ID families (`-`, `_`, `.`, `:`, `/`), numeric targets, `all`, reasons, stacked comments, same-line comments, leading comments, JSX expression comments, and multiline legacy blocks.
- Confirm equivalent valid forms produce the same normalized model and suppression result, while preserving source locations and raw text; use property-style assertions for target-order invariance, duplicate idempotence, and CRLF/LF/BOM equivalence.
- Missing targets, empty entries, duplicate separators, unsupported separators, repeated names, misspellings, extra symbols, whitespace-separated ambiguity, mixed `all`, unknown targets, invalid numeric syntax, out-of-range numbers, disabled steps, and unused `all` must recover valid entries without broadening suppression.
- Multiline block comments with prose, multiple directives, malformed closure, inline block placement, legacy start/end nesting, comment markers inside strings/templates/regexes/JSX text, and old `buildIgnoredLines()` behavior must fail closed where syntax or scope is uncertain.
- Exercise scope boundaries around decorators, overloads, chained expressions, empty statements, nested containers, comments between directives, one-versus-two blank lines, EOF, generated/minified files, parser errors, and unsupported extensions.
- Path/glob overlap, per-step path ignores, negation/precedence if supported, very long target lists, thousands of directives, repeated/incremental runs, and parallel steps must remain bounded and deterministic.
- CLI/config parity, warning suppression policy, auto-fix safety around indentation/newlines/reasons, and exit status with only suppressed findings.

### Test Changes
- Extend `packages/cli/__tests__/utils/ignore-handler.test.js` for grammar/extraction/location/compatibility behavior, including a table-driven valid-syntax matrix and malformed-input recovery assertions.
- Add engine/runner integration tests for scope association, step resolution, suppression usage, safe findings, and path/glob ignores.
- Add reporter JSON/default/compact contract tests, CLI argv/config validation tests, cache invalidation tests, and migration/autofix tests only for unambiguous cases.
- Add fixture-based tests for JS/TS/JSX/TSX and explicitly document unsupported language adapters until implemented.
- Add bounded stress tests for large files, long target lists, and thousands of directives; separately verify parser failures return diagnostics and do not suppress findings.
- Add regression tests for the known cache partition performance suite so directive-aware cache identity does not change file partition semantics or performance.

# Delivery Steps

### ✓ Step 1: Define typed directive parsing and compatibility results
- Verify the Babel-backed parser, strict selector grammar, stacking behavior, scope metadata, and legacy compatibility wrapper.
- Add or update focused utility tests for valid syntax, malformed recovery, locations, and parser-failure fail-closed behavior.

### ✓ Step 2: Add deprecation diagnostics for legacy blocks
- Ensure valid block directives remain functional while producing one stable deprecation diagnostic per occurrence.
- Verify diagnostic deduplication and migration guidance.

### ✓ Step 3: Integrate step-aware suppression and public contracts
- Resolve selectors against the loaded step registry and apply suppression centrally without skipping scans.
- Complete engine, runner, CLI/config, and public contract integration with targeted tests.

### ✓ Step 4: Extend safe reporting and cache correctness
- Report suppressed findings, ignored files, and diagnostics distinctly across reporters.
- Ensure source comments, ignore policy, and registry identity invalidate or partition caches correctly.

### ✓ Step 5: Document migration and verify regressions
- Update documentation and fixtures for preferred inline syntax and deprecated block syntax.
- Run targeted and relevant full validation, recording unrelated existing failures separately.