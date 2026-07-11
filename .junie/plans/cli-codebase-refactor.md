---
sessionId: session-260711-001444-1e49
---

# Requirements

### Overview & Goals
Refactor the CLI and core codebase into a more explicit, maintainable architecture that removes scattered flag/command conditionals, validates invocations at the boundary, generates command-specific help automatically, and replaces spacing-based output tricks with structured rendering.

The design should follow production-grade CLI conventions observed in Commander.js: declarative command definitions, aliases, typed options, required/excess-argument validation, generated help, and help/error behavior owned by the command hierarchy. Prefer the existing zero-dependency approach unless implementation evidence shows a parser dependency is necessary.

### Scope
#### In scope
- Command and subcommand registry for `run`, `fix`, `list`, `validate`, `init`, `publish`, `install`, `analysis`/`analyze`, `prune`, and `step list`.
- Central flag/argument metadata, validation, aliases, defaults, and command-specific help.
- Dispatch without the root `switch` and without command-name duplication across parser and handlers.
- Declarative translation from CLI options to config patches/actions.
- Shared command context and error/exit-code policy rather than command-level `process.exit` calls.
- Extraction of lock handling, cache-directory resolution, and cache cleanup orchestration from `commands/run.js`.
- Structured terminal output model consumed by default, compact, and JSON reporters.
- Regression coverage for existing CLI behavior and new help/validation behavior.

#### Out of scope
- Changing the public meaning of existing commands, flags, selectors, reporters, or configuration fields except where required to correct invalid invocation handling.
- Replacing the JavaScript runtime, package manager, or test framework.
- Adding unrelated engine features or redesigning the rule/check contract.
- A blind whole-codebase rewrite; unrelated modules should only be changed when they are part of a named refactoring seam.

### Functional Requirements
- `chekr --help` shows global usage, commands, aliases, and global options.
- `chekr <command> --help` shows only that command’s usage, arguments, options, and examples.
- `chekr step --help` documents `step list`; invalid subcommands produce a consistent error and relevant help.
- Unknown commands, unknown options, missing option values, invalid option values, and excess positional arguments are rejected consistently before handlers run.
- Command aliases such as `analyze`/`analysis` are declared once and dispatch to the canonical command.
- The default command remains `run` when no command is supplied.
- Help and version handling are global, while command-specific help is resolved through the command hierarchy.
- Existing options such as `--no-bail`, `--no-cache`, `--changed`, `--staged`, selectors, dotted step overrides, and report options preserve their current semantics.
- Terminal reporters use shared structured values for headings, status, columns, violations, summaries, and diagnostics; no fragile dot-count spacing is required for alignment.
- Exit behavior is centralized: successful commands return normally, validation/operational failures map to a consistent exit result, and handlers do not terminate the process directly.

### Non-Functional Requirements
- Preserve Node.js 18+ compatibility and current `bun`, Vitest, Biome, and JSDoc/type-checking conventions.
- Keep the core engine usable independently from CLI presentation concerns.
- Each milestone must remain runnable and testable; avoid a big-bang migration.
- Prefer standard library and existing helpers over a new dependency. If a parser library is later selected, document the compatibility and bundle/maintenance trade-off first.

# Technical Design

### Current Implementation
- `packages/cli/src/index.js` loads package metadata, owns global help, checks version/details/help, dispatches through a large `switch`, handles the `step list` special case, and maps all errors directly to `process.exitCode`.
- `packages/cli/src/argv/parse-argv.js` maintains an independent `COMMANDS` set, boolean/no-prefix flag sets, raw value parsing, and only global `--help`/`--version` semantics.
- `packages/cli/src/argv/cli-to-config-patch.js` contains a long sequence of flag-specific `if` statements and separately discovers dotted step overrides.
- `packages/cli/src/commands/run.js` combines invocation guards, config loading/resolution, lock acquisition/release, signal handling, cache deletion, engine execution, report-file behavior, and exit-code assignment; config resolution is duplicated for lock setup and cache clearing.
- `packages/cli/src/commands/step.js` implements a large special-case subcommand flow, while command modules generally validate their own positionals and print their own errors.
- `packages/cli/src/lib/core/reporter/default.js` combines status policy, cache-status formatting, violation field filtering, nested occurrence printing, summary calculations, and console writes. Step alignment currently uses `'.repeat(...)'` based on name length.
- Existing tests under `packages/cli/__tests__/argv`, `__tests__/core`, and command/integration coverage provide the regression safety net; helper tests already cover parsing and config transformation behavior.

### Key Decisions
1. **Use a declarative command registry as the single source of truth.** Model canonical name, aliases, description, usage, positional arguments, options, subcommands, handler, and examples together. Derive parser recognition, validation, dispatch, and help from this registry, following Commander.js’s production pattern without automatically importing a dependency.
2. **Separate parse, validate, resolve, and execute.** Parsing should produce raw tokens; command resolution should identify the command node; validation should enforce that node’s options/arguments; resolution should produce a typed command invocation; handlers should receive the invocation rather than reinterpreting argv.
3. **Use structured output renderers.** Build an internal report/presentation model and shared terminal layout primitives. Default and compact output can differ visually while JSON remains a serialization of the same semantic result.
4. **Centralize process policy at the CLI boundary.** Commands return values or typed failures; only the entrypoint maps results/errors to output and exit codes. This avoids `process.exit` from `run.js` and makes commands easier to test.
5. **Refactor incrementally by seams.** Preserve current handler signatures initially, adapt them through registry descriptors, then migrate handlers and remove legacy parser/switch paths only after equivalent tests pass.

### Proposed Changes
#### 1. Command definition and invocation layer
Add a command-definition module, for example `packages/cli/src/commands/registry.js` or `packages/cli/src/cli/command-registry.js`, containing canonical command metadata and handler references. Add focused modules such as:
- `cli/resolve-command.js` for canonical names, aliases, default command, and nested subcommand traversal.
- `cli/parse-options.js` for option token mechanics only.
- `cli/validate-invocation.js` for allowed options, required values, positional arity, conflicts, and unknown command handling.
- `cli/help.js` for global and per-command help generated from descriptors.
- `cli/cli-error.js` and `cli/execute-command.js` for consistent user-facing errors and exit outcomes.

Move `step list` into a real child command descriptor. Keep `--details` as either a registered command-level option or a first-class command if its existing UX warrants it; do not leave it as an entrypoint-only exception.

#### 2. Declarative option-to-config mapping
Replace the long imperative mapping in `argv/cli-to-config-patch.js` with option descriptors carrying a destination, coercion/parser, and optional transform. Group special semantics explicitly:
- negatable booleans (`--no-bail`, `--no-cache`, `--no-parallel`, `--no-gitignore`),
- scan mode selection (`--changed`, `--staged`),
- comma-separated selectors, include/exclude accumulation, and dotted step overrides,
- side-effect actions such as cache clearing.

Retain `coerceConfigValue`, selector parsing, and positive-integer parsing as reusable functions, but make malformed values return a typed validation error instead of silently falling through where appropriate. Ensure option precedence is documented and tested.

#### 3. Command execution context and run orchestration
Introduce a small context object containing `cwd`, parsed invocation, output writer, and process policy. Extract reusable run concerns from `commands/run.js` into focused modules:
- cache/config resolution helper used once for lock and cleanup decisions,
- `workspace-lock.js` with acquire/release and signal cleanup,
- `run-actions.js` for clear-cache and other pre-run actions,
- command result/exit-status mapping at the CLI boundary.

Use `try/finally` for lock release and avoid calling `process.exit` in command handlers. Preserve stale-lock behavior and current report-file exit semantics through tests.

#### 4. Structured reporting and terminal layout
Define semantic presentation records for step results, statuses, violations, occurrences, diagnostics, and summaries. Refactor `lib/core/reporter/default.js` into focused functions/modules, for example:
- `reporter/presentation-model.js` for normalization and status classification,
- `reporter/terminal-layout.js` for columns, labels, indentation, and separators,
- `reporter/terminal-default.js` for human-readable output,
- existing `compact.js` and `json.js` adapted to consume the shared model.

Use a fixed column/table helper or measured label column rather than manually padding each line with dots. Keep dynamic violation metadata rendering explicit through a whitelist/reserved-fields policy so arbitrary rule fields remain supported without duplicating skip logic.

#### 5. Core boundary cleanup
Review `lib/core/engine.js`, `loader.js`, `scanner.js`, `runner.js`, `validator.js`, and config helpers for similar orchestration/validation mixing. Extract only repeated or cross-cutting policies discovered during implementation:
- typed result/error shapes at engine boundaries,
- shared validation utilities for config and rule contracts,
- one config-resolution path for defaults, file config, and CLI patch,
- clear separation between file selection, check execution, cache decisions, and reporting.

Do not alter engine algorithms or performance behavior unless a test demonstrates a regression caused by the current structure.

### File Structure
Likely modified/added areas:
- `packages/cli/src/index.js`: thin bootstrap and centralized exit handling.
- `packages/cli/src/argv/parse-argv.js`: compatibility adapter or removal after registry migration.
- `packages/cli/src/argv/cli-to-config-patch.js`: descriptor-driven mapping.
- `packages/cli/src/cli/`: command registry, resolution, validation, help, errors, execution context.
- `packages/cli/src/commands/*.js`: handlers narrowed to command behavior.
- `packages/cli/src/commands/run.js`: delegate lock/actions/orchestration responsibilities.
- `packages/cli/src/lib/core/reporter/`: presentation model and terminal rendering extraction.
- `packages/cli/src/lib/core/config/`: consolidate repeated config resolution only where verified.
- `packages/cli/__tests__/argv/`, `__tests__/core/`, plus new command/help/reporter-focused tests.

### Architecture Diagram
```mermaid
graph TD
    A[CLI entrypoint] --> B[Command registry]
    B --> C[Token parser]
    C --> D[Invocation validator]
    D --> E[Command handler]
    E --> F[Core engine]
    F --> G[Structured result]
    G --> H[Default renderer]
    G --> I[Compact renderer]
    G --> J[JSON renderer]
    H --> K[Output writer]
    I --> K
    J --> K
```

### Risks and Mitigations
- **Behavior drift in parsing:** snapshot existing argv tests and add parity tests before deleting the old parser.
- **Breaking undocumented flags:** generate the registry from the complete current flag inventory, including dotted selectors and legacy aliases, then reject only truly unknown inputs.
- **Help text regressions:** test global, every command, and nested `step list` help as rendered strings or normalized sections.
- **Exit-code changes:** test command results and subprocess behavior separately; keep process termination exclusively in the bootstrap.
- **Over-abstraction:** keep the registry and output model small; do not introduce a generic framework or dependency until the project demonstrates a need.
- **Reporter output churn:** preserve semantic content and add stable snapshots/golden cases only for intentional layout changes.

# Testing

### Validation Approach
Use the existing Vitest suites as the contract, add focused unit tests around the new seams, and run the repository verification commands after each migration milestone: `bun run lint`, `bun run typecheck`, `bun run test:all`, and `bun run smoke`.

### Key Scenarios
- No command invokes `run`.
- Global `--help` and `--version` work before and after commands where supported.
- Every canonical command and alias resolves to the expected handler.
- `chekr run --help`, `chekr step --help`, and `chekr step list --help` show command-specific content.
- Unknown commands/options, missing values, invalid values, invalid subcommands, and excess positionals fail consistently.
- Existing `run` options map to equivalent config patches, including negated booleans, scan modes, selectors, includes/excludes, report settings, and dotted step constants.
- `run --clear-cache` and lock acquisition/release preserve current behavior, including stale locks and interrupted runs.
- Reporter outputs preserve pass/fail/cached/empty-scope semantics, nested child statuses, violations, occurrences, diagnostics, summaries, and JSON fields.
- Default output remains readable with short and long step names without dot-padding assumptions.

### Edge Cases
- Alias collisions and canonical/alias precedence.
- `--flag=value` versus `--flag value`, values beginning with `-`, empty values, malformed JSON step overrides, and repeated options.
- Conflicting scan modes and mutually exclusive options.
- Lock files whose owner exits, cannot be parsed, or disappears during cleanup.
- Empty results, fully cached results, zero files in scope, multiple violations, arbitrary violation metadata, and non-object occurrence entries.

### Test Changes
- Extend `packages/cli/__tests__/argv.test.js` and `__tests__/argv/` for registry resolution, option validation, help, aliases, and config mapping parity.
- Add command-level tests for nested `step` behavior and centralized error/exit outcomes.
- Add focused tests for extracted lock/config-action orchestration.
- Add reporter tests for the structured presentation model and default/compact/JSON parity.
- Keep integration and smoke tests covering end-to-end command execution; remove or update tests only when they assert obsolete implementation details rather than behavior.

# Delivery Steps

### ✓ Step 1: Inventory and lock down current CLI behavior
A complete command/option/handler contract and regression baseline exists before structural changes begin.
- Catalog every command, alias, subcommand, positional argument, flag, default, conflict, and current help/error behavior from `packages/cli/src/index.js`, `argv/parse-argv.js`, `argv/cli-to-config-patch.js`, and all command modules.
- Add characterization tests for global help, command dispatch, unknown inputs, `step list`, `--details`, exit codes, and representative flag-to-config mappings.
- Run `bun run lint`, `bun run typecheck`, `bun run test:all`, and `bun run smoke` to establish the baseline.

### ✓ Step 2: Introduce the declarative command registry and generated help
Command resolution, validation, dispatch, aliases, and global/per-command help are driven by one registry instead of duplicated conditionals.
- Add command descriptors for all current commands and `step list`, including aliases, positional rules, options, descriptions, and handlers.
- Implement command traversal, default `run` resolution, unknown-command handling, and nested subcommand validation.
- Generate global and command-specific help from descriptors, including automatic help behavior and usage examples.
- Replace the root `switch` in `src/index.js` with registry-based execution while retaining an adapter for existing handler signatures.
- Add tests for every command, alias, help level, invalid command, missing option value, unknown option, and excess positional case.

### ✓ Step 3: Replace imperative flag handling with typed option descriptors
CLI options are parsed and transformed through reusable descriptors with explicit validation and no long flag-mapping chain.
- Refactor `cli-to-config-patch.js` around option metadata and named transforms for booleans, numbers, selectors, scan modes, paths, accumulators, and actions.
- Preserve and test dotted step configuration overrides, JSON coercion, negated flags, repeated values, and option precedence.
- Move malformed-value and conflicting-option checks into invocation validation so handlers receive a valid invocation.
- Remove duplicate command/flag registries after parity tests pass.

### ✓ Step 4: Separate command orchestration and process policy
Command handlers return testable results while shared runtime concerns are isolated and process exit policy is centralized.
- Extract workspace locking and signal cleanup from `commands/run.js` into a focused lock module.
- Consolidate config resolution for lock placement and cache actions into one reusable path.
- Extract clear-cache and other pre-run actions from the command handler.
- Make `index.js` the sole owner of final error rendering and exit-code mapping; remove direct `process.exit` calls from command logic.
- Add unit and integration coverage for stale locks, cleanup on failure, cache clearing, report-file semantics, and interrupted runs.

### ✓ Step 5: Build structured reporters and finish focused core cleanup
Human-readable output, compact output, and JSON output consume a shared semantic model with stable layout behavior.
- Extract step status classification, violation normalization, occurrence rendering, diagnostics, and summary data into a presentation model.
- Add reusable terminal layout primitives for columns, indentation, headings, separators, and labels; remove dot-repeat alignment from `reporter/default.js`.
- Adapt `default.js`, `compact.js`, and `json.js` to the shared model while preserving their contracts.
- Review engine/config/loader/scanner/runner boundaries for only the remaining duplicated validation and orchestration policies, extracting focused helpers where they reduce concepts rather than relocate them.
- Add reporter parity/edge-case tests, then run the full lint, typecheck, test, and smoke verification suite.

### ✓ Step 6: Establish dedicated logging and composable reporter primitives
All user-facing output flows through an injectable logger or reporter writer, and terminal layout exposes reusable `table`, `column`, `row`, `heading`, `status`, and `separator` functions.
- Add a small logger boundary with stdout/stderr levels, child context, and test-friendly writers.
- Remove direct console writes from reporter modules and the CLI bootstrap.
- Export reusable terminal layout primitives and make default/text report rendering consume them.
- Add focused tests for logger routing, layout composition, and reporter output parity.