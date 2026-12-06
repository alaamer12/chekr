# CHEKR vNext Architecture

**Status:** Implemented contract baseline for the vNext redesign

**Runtime:** Node.js 18+ ESM

**Package:** `@chekr/cli`

## 1. Product boundary

CHEKR is a runner process for checker modules supplied by the user.

The user owns:

- which checker modules exist;
- which targets those checkers run against;
- checker parameters and reusable invocation profiles;
- validation intent and remediation logic inside each checker.

CHEKR owns:

- loading and validating configuration;
- importing and validating checker descriptors;
- resolving named targets once into immutable file snapshots;
- executing selected checkers in declaration order;
- isolating checker failures;
- normalizing findings into logical issues and occurrences;
- applying typed inline suppression;
- grouping issues for useful consumption;
- rendering compact agent JSON and a human terminal view.

CHEKR does not generate checkers, infer requirements, maintain a requirement registry, or prove that a task's requirements are complete.

## 2. Package and dependency boundaries

The installable package remains `@chekr/cli`. There is one release unit and no independently versioned core, helpers, or types package.

```text
packages/cli/
  src/
    bin.js
    index.js
    contracts/
    core/
      config/
      checkers/
      targets/
      cache/
      engine.js
      execute.js
    model/
    reporters/
    cli/
    commands/
  types/
    contracts.d.ts
```

Dependency direction:

```text
cli -> core -> model
reporters -> model
contracts -> model types only
```

Core does not import CLI logging, terminal formatting, `process.stdout`, or reporters. The CLI owns streams, signals, exit codes, and report-file writes.

Public exports:

- `@chekr/cli`: `defineConfig`, `defineChecker`, and `run`.
- `@chekr/cli/contracts`: checker authoring helper plus public contracts.
- `@chekr/cli/reporters`: pure agent and terminal formatting functions.

Importing the package root has no side effects. The executable is `src/bin.js`.

## 3. Authoring API

### 3.1 Configuration

Configuration default-exports `defineConfig(...)`.

```js
import { defineConfig } from "@chekr/cli";

export default defineConfig({
  targets: {
    source: {
      root: ".",
      mode: "full",
      include: ["src/**/*.{js,jsx,ts,tsx}"],
      exclude: ["node_modules/**", "dist/**"],
      gitignore: true,
    },
  },
  checkers: {
    "no-raw-colors": {
      module: "./.chekr/checks/no-raw-colors.js",
      target: "source",
      params: { message: "Use a design token" },
    },
  },
  profiles: {
    review: { failFast: false, grouping: "auto" },
  },
  invocations: {
    review: {
      profile: "review",
      targets: { source: "changed" },
    },
  },
});
```

`defineConfig` validates shape and returns the original plain descriptor. It does not register global state.

Parameter precedence:

```text
checker default
  -> registration params
  -> profile params
  -> invocation params
  -> CLI/programmatic overrides
```

Unknown checkers, targets, profiles, invocations, and parameters are errors.

### 3.2 Checker modules

A checker default-exports `defineChecker(...)`. A module may be one file or a directory module with sibling helpers.

```js
import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "no-raw-colors",
  description: "Reject raw color literals",
  parameters: {
    message: { type: "string", default: "Use a design token" },
  },
  run({ files, params, signal, progress }) {
    const issues = [];

    for (const file of files) {
      if (file.status !== "present") continue;
      signal.throwIfAborted();

      file.text.split("\n").forEach((line, index) => {
        if (!/#[0-9a-fA-F]{6}\b/.test(line)) return;

        issues.push({
          issueId: "raw-color",
          rule: "raw-color",
          message: params.message,
          severity: "error",
          fixStrategy: "use-design-token",
          occurrences: [{ file: file.path, line: index + 1 }],
        });
      });

      progress({ phase: "scan", completed: 1, total: files.length });
    }

    return { issues };
  },
});
```

Contract:

- `name` is canonical and unique within a run.
- `parameters` declares accepted keys, primitive/JSON types, defaults, descriptions, and optional custom validators.
- `prepare` may build checker-owned optimization state.
- `run` receives shared targets, resolved parameters, prepared state, an `AbortSignal`, phased progress, and a checker-scoped cache.
- `run` returns `{ issues, diagnostics?, stats? }`.
- `dispose` releases prepared state in `finally`.
- Returned issues are validation failures. Exceptions and malformed results are checker errors.
- Diagnostics carry non-fatal conditions such as parser fallback, unreadable files, or truncated results.

There is no filename discovery, derived export naming, arity dispatch, `context.report`, or file/repo/project hook split.

## 4. Target resolution

Users declare named targets. CHEKR resolves each selected target once.

A file snapshot contains:

```ts
{
  path: string;
  text: string | null;
  status: "present" | "deleted" | "unreadable";
  changed: boolean;
  contentHash: string | null;
}
```

Rules:

- Paths are root-relative, normalized, sorted, and deduplicated.
- Existing files are read once into immutable snapshots.
- Deleted files remain visible with `text: null`.
- Unreadable files remain visible with an explicit status.
- `full` applies include/exclude/gitignore selection.
- `changed` includes staged and unstaged tracked changes against `HEAD`, plus untracked files.
- `staged` includes only the cached diff.
- Git modes outside a repository fail explicitly.
- Checkers sharing a target receive the same snapshot and do not rescan it.

Git commands use fixed argument arrays through `execFile` without a shell.

## 5. Execution lifecycle

```text
load config
  -> select invocation
  -> import and validate checkers
  -> resolve parameters
  -> resolve selected targets once
  -> compile ordered run plan
  -> execute checkers sequentially
  -> normalize and suppress findings
  -> aggregate logical issues
  -> derive counts
  -> group issues
  -> return canonical result
  -> render outside core
```

Execution defaults:

- Every selected checker runs.
- `failFast` stops after the first failed or errored checker.
- Fail-fast records later checkers as skipped with a reason.
- Checker exceptions are isolated; later checkers continue unless fail-fast is active.
- Cancellation uses a run-local `AbortController`; prepared state is disposed in `finally`.
- No selected checkers is a successful explicit no-op.
- A selected checker with an empty target still runs.

Exit codes:

- `0`: pass or no-op.
- `1`: findings or checker errors.
- `2`: configuration, target, or module-load errors.
- `130`: cancelled.

## 6. Canonical result model

### 6.1 Issues and occurrences

A logical issue contains one explanation and zero or more occurrences.

```ts
{
  id: string;
  checker: string;
  issueId?: string;
  rule: string;
  message: string;
  severity: "info" | "warning" | "error";
  fixStrategy?: string;
  suppressWhen?: "any-occurrence";
  occurrences: Occurrence[];
  metadata?: Record<string, unknown>;
}
```

An occurrence may contain file, line, column, end range, role, function name, snippet, and checker-specific metadata.

Identity precedence:

1. `checker.name + issueId`.
2. `checker.name + rule + exact trimmed message + fixStrategy + severity`.
3. Deterministic hash of the fallback tuple.

Fallback identity never uses file paths, line numbers, fuzzy matching, or arbitrary metadata. Explicit IDs may encode checker-domain identity such as an unordered function pair.

Occurrences are deduplicated by their complete normalized tuple. Counts are derived only from canonical issues:

- logical issue count;
- occurrence count;
- distinct affected-file count;
- per-checker issue references.

### 6.2 Suppression

Typed inline directives are applied after normalization and before aggregation.

Default behavior removes suppressed occurrences and keeps an issue while any active occurrence remains. A relational issue can set `suppressWhen: "any-occurrence"` so ignoring either side suppresses the whole relationship.

Suppressed issue and occurrence counts are reported separately. Legacy block-ignore compatibility is not part of vNext.

### 6.3 Checker-scoped cache

CHEKR does not automatically cache or replay issues.

A checker may use:

```ts
cache.get(key): Promise<unknown | undefined>;
cache.set(key, value): Promise<void>;
```

CHEKR owns the namespace identity: checker identity/version, resolved parameters, target, and target fingerprint. The checker owns keys, replay rules, and invalidation logic.

## 7. Grouping

Logical issue aggregation and presentation grouping are separate stages.

Automatic grouping evaluates:

- shared checker or identity namespace;
- shared rule;
- shared fix strategy;
- affected-file overlap;
- severity compatibility;
- occurrence volume and distribution.

The algorithm uses fixed transparent weights, strongest-first merges, cluster recomputation, lexical tie-breaking, and severity conflict checks. It is deterministic and testable.

Explicit overrides:

```ts
grouping: "auto" | "none" | {
  by: "rule" | "fixStrategy" | "checker" | "severity"
}
```

Groups contain issue IDs, never copied issue objects.

## 8. Reporting

### 8.1 Agent JSON

Agent JSON is compact single-line stdout and the default for non-TTY stdout.

The payload contains:

- schema version, status, and pass flag;
- summary counts;
- checker statuses and issue references;
- canonical issues with occurrences;
- group definitions and issue references;
- checker errors and diagnostics.

There are no raw violation copies under checker or group records.

### 8.2 Terminal

The terminal renderer consumes the same canonical result:

- summary first;
- grouped issue headings;
- primary locations and snippets;
- fix-strategy hints;
- progressive disclosure for additional occurrences;
- separate error and skipped sections;
- TTY-only color and deterministic ordering.

Progress writes to stderr only when enabled. Agent stdout is never polluted by progress or human formatting.

## 9. CLI

Commands:

- `run`: execute the selected invocation or all registered checkers.
- `list`: inspect registered checkers and parameters.
- `validate`: validate config and checker descriptors without running checks.
- `init`: scaffold a minimal config and checker module.

Explicit overrides include:

- `--param checker.name=value`;
- `--path`;
- `--changed`;
- `--staged`;
- `--fail-fast`;
- `--group-by`;
- `--format agent|terminal`.

`fix`, marketplace, analysis history, built-in graph indexing, and watch mode are outside initial vNext.

## 10. Error and cancellation model

- Configuration and module-load errors stop before execution.
- Checker exceptions become structured checker errors.
- Malformed checker results become checker errors.
- Diagnostics never silently change pass/fail status.
- Cancellation stops before the next checker and aborts cooperative checker work through `AbortSignal`.
- `dispose` always runs for prepared checker state.

## 11. Breaking changes

- Explicit registration replaces `check_*.js` discovery.
- `defineConfig` and `defineChecker` are the only authoring style.
- The previous configuration, invocation, and parameter model is removed.
- Checker modules use one descriptor and one `run` function.
- Results use issues and occurrences instead of flat violations and step arrays.
- Package root import is side-effect free.
- Public subpath exports are limited to the package root, contracts, and reporters.
- The separate types workspace is removed.
- Built-in fix, marketplace, analysis, graph indexing, and watch surfaces are removed from initial vNext.
- Legacy docs, fixtures, and dogfood checks are replaced rather than preserved as compatibility examples.

## 12. Verification model

Verification covers:

- authoring-helper validation and type inference;
- config and parameter precedence;
- target modes, hashes, deleted/unreadable files, and one-read snapshots;
- run-all, fail-fast, exception isolation, cancellation, and disposal;
- explicit/fallback issue identity and pair-scoped occurrences;
- relational suppression and count invariants;
- deterministic grouping and every explicit override;
- agent JSON purity and terminal rendering over the same model;
- checker-cache namespace isolation and checker-owned replay;
- a real multi-file duplication-checker fixture;
- packaging contents and public exports;
- minimal example scaffold, validate, list, run, fail, and agent output.

The default verification path does not run typecheck. Type declarations and runtime validation remain synchronized and typecheck is an explicit final handoff check when requested.
