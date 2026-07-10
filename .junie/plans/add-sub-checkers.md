---
sessionId: session-260710-213937-swpl
---

# Requirements

### Overview & Goals
Introduce nested sub-checkers inside a configured checker step. A parent step may execute its child checkers sequentially or as a complete parallel family, show nested progress, aggregate failures, and preserve parent/child identity in reports.

### Scope
#### In scope
- Add a per-parent-step `parallel_family` setting.
- Add nested child checker declarations that reuse existing checker IDs and loading conventions.
- Support explicit inheritance of selected parent-resolved fields, with an engine-maintained allowlist and exclusions such as `optimize`.
- Execute one visible nesting level in the first release while representing execution/results recursively and enforcing a configurable or documented maximum depth of five for future nesting.
- Aggregate parent and child violations/statuses into the containing step result without losing child identity.
- Extend terminal/JSON/compact reporting and progress rendering to show family and child context.
- Cover validation, execution order, inheritance, failure aggregation, caching, and reporter output with tests.

#### Out of scope
- A new checker implementation format; children use existing check IDs and loader behavior.
- Conditional child execution based on parent violations.
- Cancelling already-started siblings in a parallel family.
- Making children inspect parent-produced output instead of normal scan inputs.

### Functional Requirements
1. A step can declare nested sub-checkers using the existing checker ID contract.
2. Without `parallel_family`, the parent runs first, followed by children in declaration order; the family collects results according to the existing bail policy rather than silently changing top-level semantics.
3. With `parallel_family: true`, parent and children start as one family, all family members are allowed to settle, and failures are aggregated afterward.
4. Children inherit only fields on an explicit engine allowlist; child values override inherited values, and non-inheritable fields are not copied accidentally.
5. The containing step fails if the parent or any child fails; child violations retain their child checker ID and parent/family relationship.
6. Progress displays the current parent/child context and does not corrupt output when family members run concurrently.
7. Existing flat configurations remain behaviorally compatible.

# Technical Design

### Current Implementation
- `packages/cli/src/lib/core/runner.js` owns `prepareStep()`, `executeStep()`, `runSteps()`, file/repo checker invocation, cache replay/write, suppression, bail, and flat `StepResult` creation.
- `packages/cli/src/lib/core/progress.js` stores one active step name and renders one progress bar, so nested/family context needs a scoped progress model rather than another global string.
- `packages/cli/src/lib/core/loader.js` resolves loaded checks; children should pass through this existing ID-based loading path.
- `packages/cli/src/lib/helpers/config/resolve-step-config.js` and `merge-config.js` are the existing global-to-step resolution points.
- `packages/cli/src/lib/helpers/config/validate-config.js` validates flat `steps` and throws path-aware `ConfigError`; `types/chekr.config.d.ts` and `types/schema.zod.js` are the public/config schema counterparts.
- `packages/cli/src/lib/core/reporter/default.js`, `compact.js`, and `json.js` consume step results and must be updated for nested result metadata without breaking existing JSON consumers.

### Key Decisions
- Model a family as a recursive execution node: a parent checker plus `children`, with a depth guard (initially one configured level, internal model ready for depth five).
- Keep `parallel_family` on the parent `StepConfig`; do not change the existing global `parallel` meaning.
- Resolve children through the existing checker loader and `resolveStepConfig`, then apply an explicit inheritance policy map. Inherit file-selection/runtime fields approved by policy (for example extensions and scope); exclude `optimize` and any other fields marked non-inheritable. Child config always wins.
- Use `Promise.all`/settlement semantics for a parallel family so every started member reports, while sequential execution preserves declaration order and supports existing bail behavior.
- Keep cache keys/result identity child-specific and include parent/family context in returned metadata so cached child findings cannot collide with the parent.

### Proposed Changes
1. Add normalized family configuration and recursive execution helpers around `prepareStep()`/`executeStep()` rather than duplicating checker invocation logic.
2. Separate checker execution from family orchestration: one reusable node runner returns a recursive result tree; `runSteps()` flattens top-level results only where legacy APIs require it.
3. Add a `parentId`, `depth`, and child-result collection to result objects; aggregate violations and status at the parent step while preserving each violation’s originating check ID.
4. Add scoped progress APIs that accept family path/child label and safely serialize or coordinate concurrent updates; JSON/report-file mode should remain non-interactive.
5. Validate `subCheckers` recursively with path-specific errors, `parallel_family` as boolean, duplicate IDs/invalid nesting, and the chosen depth limit.
6. Update config resolution/types/schema/docs and preserve the existing flat-step behavior when `subCheckers` is absent.

### Data Models / Contracts
```js
/** @typedef {object} CheckerNodeConfig
 * @property {string} id
 * @property {boolean} [parallel_family]
 * @property {CheckerNodeConfig[]} [subCheckers]
 */

/** @typedef {object} CheckerResult
 * @property {string} id
 * @property {string|null} parentId
 * @property {number} depth
 * @property {'pass'|'fail'|'skip'} status
 * @property {Array<Record<string, unknown>>} violations
 * @property {CheckerResult[]} children
 */
```
The public names should follow the project’s existing casing conventions after confirmation in implementation; the runtime validator, `.d.ts`, and Zod schema must agree.

### File Structure
- Modify `packages/cli/src/lib/core/runner.js` to orchestrate families and aggregate recursive results.
- Modify `packages/cli/src/lib/core/progress.js` for nested/family progress context.
- Modify `packages/cli/src/lib/helpers/config/validate-config.js` and `resolve-step-config.js` for recursive validation and allowlisted inheritance.
- Modify `packages/cli/src/lib/core/reporter/default.js`, `compact.js`, `json.js`, and reporter index wiring as needed for nested output.
- Modify `types/chekr.config.d.ts`, `types/schema.zod.js`, and related type/schema tests.
- Update README/docs and example configuration with sequential and parallel-family examples.
- Add focused CLI tests beside existing `packages/cli/__tests__` runner/config/progress/reporter tests and extend `types/__tests__/config.schema.test.js`.

### Risks
- Concurrent progress writes can interleave; use a single family-aware renderer and suppress interactive rendering for JSON output.
- Cache replay may duplicate or lose child findings; child cache identity must include the child checker ID and resolved effective config.
- Existing consumers may expect flat result arrays; preserve legacy top-level shape or introduce additive nested fields with compatibility tests.
- Parent `bail` semantics are ambiguous when sequential children follow a failed parent; implementation must encode and test the repository’s existing bail convention rather than infer a new one.

# Testing

### Validation Approach
Run the project’s existing Bun/Vitest checks plus type validation and targeted CLI scenarios. Verify both legacy flat configs and new nested families.

### Key Scenarios
- Flat step with no children behaves exactly as before.
- Parent followed by children executes in declaration order when `parallel_family` is false.
- Parallel family starts parent and children together, waits for all members, and aggregates all violations.
- A passing parent with a failing child fails the containing step; multiple child failures retain distinct IDs.
- Child overrides an inheritable field; omitted inheritable fields come from the parent; excluded fields such as `optimize` do not propagate.
- Existing loader IDs resolve identically for top-level and nested checks.
- Default, compact, and JSON reporters show family/child identity without breaking existing flat output.
- Cache hits restore parent and child findings independently and do not mix same-named IDs across families.

### Edge Cases
- Invalid nested shape, invalid child ID, duplicate sibling IDs, invalid `parallel_family`, and excessive depth produce path-specific `ConfigError`s.
- Empty child arrays, disabled parent/child, zero files, repo-level checks, suppression directives, `bail`, and interrupted runs remain safe.
- Parallel progress cannot corrupt JSON output or leave a stale terminal progress line.

### Test Changes
- Add runner tests for sequential and parallel family orchestration and aggregate status.
- Add config validator/resolution tests for recursive shape, inheritance allowlist, exclusions, and depth.
- Add progress/reporter snapshots or assertions for nested terminal and JSON output.
- Add cache regression tests for child-specific cache entries and replay.
- Extend type/schema tests and run `bun run typecheck`, CLI tests, type tests, and the repository verification command.

# Delivery Steps

### ✓ Step 1: Define nested configuration and public contracts
Nested checker configuration is validated, typed, and resolved with explicit inheritance rules.

- Extend `validate-config.js`, `resolve-step-config.js`, and config helpers for `subCheckers`, per-step `parallel_family`, duplicate/depth checks, and path-aware errors.
- Add recursive `SubCheckerConfig`/result-facing types in `types/chekr.config.d.ts` and mirror them in `types/schema.zod.js`.
- Establish and test the allowlist of inherited fields, including explicit non-inheritance for `optimize`.
- Add representative config documentation/examples.

### ✓ Step 2: Implement family orchestration in the runner
The CLI executes parent and child checkers as a sequential or parallel family and returns aggregated recursive results.

- Refactor `runner.js` around reusable checker-node preparation/execution rather than duplicating parent logic.
- Load child implementations through the existing checker ID loader.
- Execute parent-then-children when `parallel_family` is false and settle the complete family when true.
- Preserve child IDs, parent relationships, depth, violations, bail behavior, suppression, and independent cache identities.
- Add runner and cache regression coverage.

### ✓ Step 3: Add nested progress and reporter output
Interactive and machine-readable output exposes family and child progress/results without breaking flat output.

- Extend `progress.js` with family-aware context and safe handling for concurrent members.
- Update default, compact, and JSON reporters to render additive parent/child metadata and aggregate statuses.
- Ensure report-file/JSON mode never receives terminal progress noise.
- Add reporter and progress tests for sequential, parallel, cached, and failing families.

### ✓ Step 4: Document and verify the feature end to end
The sub-checker feature is documented and validated against existing project behavior.

- Update README/docs with nested configuration, inheritance, sequential execution, parallel-family execution, and result examples.
- Run focused CLI and type/schema tests plus lint, typecheck, and the repository verification workflow.
- Confirm unchanged behavior for existing flat configurations and record any compatibility constraints in the documentation.