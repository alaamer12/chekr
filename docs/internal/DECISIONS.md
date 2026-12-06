# CHEKR vNext Design Decisions

## DD-01: CHEKR is a runner, not a requirement authority

Users own checker scripts, targets, parameters, and validation intent. CHEKR owns configuration, discovery by explicit registration, target resolution, execution, result normalization, grouping, and reporting.

No requirement registry, coverage ontology, checker generation, or inferred validation scope is introduced.

## DD-02: One installable package

`@chekr/cli` contains the executable, programmatic API, contracts, engine, model, reporters, and declarations.

Separate core/helpers/utils/types packages would add release overhead without an independently versioned consumer. Internal dependency direction still separates CLI, core, model, and reporters.

## DD-03: Helper-based authoring with default exports

Configuration uses `export default defineConfig(...)`. Checkers use `export default defineChecker(...)`.

The helpers validate shape and preserve type inference while returning plain descriptors. Raw descriptor exports are not a second compatibility path.

## DD-04: Explicit registration replaces filename discovery

Configuration names each checker module and target. Checker registration order is execution order.

Implicit `check_*.js` scanning, derived export names, and arity-based hook dispatch are removed.

## DD-05: Named targets resolve once

Users declare named targets. CHEKR resolves selected targets once into immutable snapshots and shares them with every checker using that target.

Snapshots include path, text, presence/read status, changed flag, and content hash. Deleted and unreadable files remain visible.

## DD-06: One checker lifecycle

A checker has optional `prepare`, required `run`, and optional `dispose`.

File, repository, and project hook variants are replaced by one run contract. Optimization remains checker-owned.

## DD-07: Run all by default

Every selected checker runs unless `failFast` is enabled. Fail-fast records later checkers as skipped with a reason.

This gives AI agents the complete actionable picture in one pass.

## DD-08: Findings and checker errors are distinct

Returned issues mean validation failures. Exceptions and malformed results mean checker errors. Diagnostics represent non-fatal partial-analysis conditions.

Later checkers continue after either failure unless fail-fast is active.

## DD-09: Canonical issues contain occurrences

A logical issue has one explanation and zero or more occurrences. Occurrences carry location, range, role, function identity, snippet, and metadata.

There are no raw violation copies under checker or group records.

## DD-10: Explicit identity with conservative fallback

`checker.name + issueId` is the primary identity. The fallback uses checker, rule, exact trimmed message, fix strategy, and severity.

File paths, line numbers, fuzzy messages, and arbitrary metadata never participate in fallback identity.

## DD-11: Relational suppression is explicit

Typed same-line directives suppress occurrences by `all`, checker name, or issue ID. Legacy block ranges are unsupported.

An issue may set `suppressWhen: "any-occurrence"` when its meaning depends on every location, such as a duplicated function pair.

## DD-12: Checker-scoped cache, no automatic issue replay

CHEKR provides a cache namespace based on checker identity/version, resolved parameters, target, and target fingerprint. The checker owns keys and replay decisions.

The engine does not automatically cache or replay issues.

## DD-13: Deterministic automatic grouping

Automatic grouping scores checker, identity namespace, rule, fix strategy, file overlap, severity, occurrence volume, and distribution. Fixed weights, strongest-first merges, and lexical tie-breaks keep it deterministic.

Explicit grouping overrides remain available. Groups contain issue IDs only.

## DD-14: Agent JSON and terminal share one result

Agent JSON is compact single-line stdout and the non-TTY default. Terminal output is the TTY default.

Renderers are pure. The CLI owns stream selection, TTY color, progress, errors, report files, and exit codes.

## DD-15: Run-local cancellation

Each run owns an `AbortController`. Checkers poll the signal cooperatively. Prepared state is disposed in `finally`.

Process-global cancellation and progress flags are removed.

## DD-16: No backward compatibility

Legacy config, rule hooks, result arrays, package exports, commands, docs, and fixtures are replaced rather than shimmed.

Initial vNext excludes fix, marketplace, analysis history, built-in graph indexing, and watch mode. They may return later only on top of the new contracts.
