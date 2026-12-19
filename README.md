# CHEKR

CHEKR is a runner process for user-authored checker modules. It resolves the targets you select, executes the checkers you register, groups their findings into logical issues, and produces compact feedback for AI agents or a readable terminal report.

CHEKR does not generate checkers, infer requirements, or decide what validation means. Those decisions stay with the project.

## Install

```bash
bun add -D @chekr/cli
```

Node.js 22.18 or newer is required.

## Quick start

```bash
bunx chekr init
bunx chekr validate
bunx chekr run
```

`init` creates:

```text
project/
  chekr.config.js
  .chekr/
    checks/
      example.js
```

## Project structure

```text
project/
  chekr.config.js
  src/
  .chekr/
    checks/
      no-raw-colors.js
      no-debugger/
        index.js
        helpers.js
```

A checker can be one file or a directory module. Modules are registered explicitly; CHEKR does not scan directories implicitly.

## Configuration

```js
// chekr.config.js
import { defineConfig } from "@chekr/cli";

export default defineConfig({
  targets: {
    source: {
      root: ".",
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
    review: {
      failFast: false,
      grouping: "auto",
    },
  },
  invocations: {
    review: {
      profile: "review",
      targets: { source: "changed" },
    },
  },
});
```

Parameter precedence:

```text
checker default
  -> registration params
  -> profile params
  -> invocation params
  -> CLI/programmatic overrides
```

## Checker module

```js
// .chekr/checks/no-raw-colors.js
import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "no-raw-colors",
  description: "Reject raw color literals",
  parameters: {
    message: { type: "string", default: "Use a design token" },
  },
  run({ files, params, signal }) {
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
    }

    return { issues };
  },
});
```

The same `issueId` across files becomes one logical issue with multiple occurrences. Different `issueId` values remain separate even when they share a rule or message.

## Targets

CHEKR resolves each selected named target once and shares immutable file snapshots with its checkers.

```ts
{
  path: string;
  text: string | null;
  status: "present" | "deleted" | "unreadable";
  changed: boolean;
  contentHash: string | null;
}
```

Target modes:

- `full`: filesystem include/exclude/gitignore selection.
- `changed`: staged and unstaged tracked changes plus untracked files.
- `staged`: staged changes only.

Git modes fail explicitly outside a Git repository.

## Execution

- Every selected checker runs by default.
- `--fail-fast` stops after the first failed or errored checker.
- Checker exceptions are isolated and reported as checker errors.
- `AbortSignal` supports cooperative cancellation.
- `prepare`/`dispose` allow checker-owned optimization and cleanup.
- Checkers can use a checker-scoped `cache.get(key)`/`cache.set(key, value)` service.

## Results

A checker returns:

```js
{
  issues: [],
  diagnostics: [], // optional non-fatal conditions
  stats: {},       // optional checker metrics
}
```

A logical issue contains:

- `issueId`: optional stable checker-domain identity;
- `rule`, `message`, and `severity`;
- optional `fixStrategy` and `metadata`;
- one or more `occurrences`;
- optional `suppressWhen: "any-occurrence"` for relational findings.

Occurrences can include file, line, column, end range, role, function name, snippet, and metadata.

## Grouping

CHEKR separates logical issue aggregation from presentation grouping.

Automatic grouping is deterministic and considers checker, rule, fix strategy, affected-file overlap, severity, and occurrence volume. Users can override it:

```js
grouping: "auto"
grouping: "none"
grouping: { by: "rule" }
grouping: { by: "fixStrategy" }
grouping: { by: "checker" }
grouping: { by: "severity" }
```

Groups reference issue IDs; findings are not copied into multiple result layers.

## CLI

| Command | Purpose |
|---|---|
| `chekr run [invocation]` | Run the selected invocation or every registered checker |
| `chekr list` | Inspect registered checkers and parameters |
| `chekr validate` | Validate config and checker descriptors without running |
| `chekr init` | Scaffold a minimal config and checker |

Common run flags:

```text
--config <path>
--param checker.name=value
--path <path>
--changed
--staged
--fail-fast
--group-by <mode>
--format agent|terminal
--progress
```

Non-TTY stdout defaults to compact agent JSON. TTY stdout defaults to the terminal renderer. Progress and errors use stderr.

Exit codes:

- `0`: passed or no-op.
- `1`: findings or checker errors.
- `2`: configuration, target, module-load, or usage errors.
- `130`: cancelled.

## Programmatic API

```js
import { run } from "@chekr/cli";

const result = await run({
  cwd: process.cwd(),
  invocation: "review",
  failFast: false,
  grouping: "auto",
});

console.log(result.passed);
console.log(result.issues);
```

Importing `@chekr/cli` has no side effects.

## Documentation

The full documentation index lives in [docs/README.md](docs/README.md). Key entry points:

- [Configuration](docs/CONFIG.md) — targets, checkers, profiles, invocations
- [CLI reference](docs/CLI.md) — commands, flags, output formats, exit codes
- [Checker authoring](docs/RULE_AUTHORING.md) — `defineChecker` in TypeScript & JavaScript
- [Benchmarks](docs/BENCHMARKS.md) — measured cold/warm run times and reproduction
- [Contributing](docs/CONTRIBUTING.md) — setup, gates, and architecture rules
- [Internal architecture](docs/internal/ARCHITECTURE.md) — package layout and execution model

## vNext breaking changes

CHEKR vNext intentionally removes the previous script-runner API:

- explicit registration replaces `check_*.js` discovery;
- `defineConfig` and `defineChecker` are the only authoring style;
- named targets replace per-step scanning fields;
- one `run` function replaces file/repo/project hook variants;
- issues and occurrences replace flat violation arrays;
- package root import is side-effect free;
- fix, marketplace, analysis history, built-in graph indexing, and watch mode are not part of initial vNext.

## License

MIT.
