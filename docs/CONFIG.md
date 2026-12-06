# Configuration

CHEKR configuration is code-first JavaScript. The file default-exports `defineConfig(...)`.

## Minimal configuration

```js
import { defineConfig } from "@chekr/cli";

export default defineConfig({
  targets: {
    source: {
      root: ".",
      include: ["src/**/*.{js,jsx,ts,tsx}"],
    },
  },
  checkers: {
    "no-debugger": {
      module: "./.chekr/checks/no-debugger.js",
      target: "source",
    },
  },
});
```

`targets` and `checkers` are required. A missing default `chekr.config.js` produces an empty no-op configuration. An explicitly requested missing or invalid config is an error.

## Targets

```ts
interface TargetDefinition {
  root?: string;
  mode?: "full" | "changed" | "staged";
  include?: string[];
  exclude?: string[];
  gitignore?: boolean | string;
}
```

| Field | Default | Meaning |
|---|---|---|
| `root` | `.` | Target root, resolved from the project working directory |
| `mode` | `full` | Selection mode |
| `include` | all files | Glob patterns; `*`, `**`, `?`, and `{a,b}` are supported |
| `exclude` | `[]` | Glob patterns applied after inclusion |
| `gitignore` | disabled | `true` reads `<root>/.gitignore`; a string reads a custom root-relative file |

Paths in snapshots are relative to the target root, normalized to POSIX separators, sorted, and deduplicated.

### Modes

- `full`: walks the filesystem and applies include/exclude/gitignore.
- `changed`: unions unstaged tracked changes, staged tracked changes, and untracked non-ignored files.
- `staged`: uses only the cached Git diff.

Deleted paths remain in the snapshot with `status: "deleted"` and `text: null`. Unreadable paths use `status: "unreadable"`.

Git modes throw outside a Git work tree. Git commands run without a shell.

## Checker registration

```ts
interface CheckerRegistration {
  module: string;
  target: string;
  params?: Record<string, unknown>;
}
```

- `module` is an explicit path to a JavaScript file or directory module containing `index.js`.
- `target` must name a declared target.
- The registration key must match the checker descriptor's `name`.
- Registration order is execution order.

There is no implicit directory discovery.

## Parameters

A checker declares its accepted parameters:

```js
parameters: {
  mode: {
    type: "string",
    default: "token",
    description: "How raw colors should be reported",
    validate(value) {
      if (!["token", "off"].includes(value)) throw new Error("Invalid mode");
    },
  },
}
```

Supported types:

- `string`
- `number` — finite numbers only
- `boolean`
- `json` — acyclic JSON values only

Unknown parameter keys are errors. Defaults are deep-cloned for JSON values. Custom validators run once against the final resolved value.

Precedence:

```text
checker default
  -> registration params
  -> profile params
  -> invocation params
  -> CLI/programmatic params
```

CLI values use declared types for coercion:

```bash
chekr run --param no-raw-colors.mode=token
chekr run --param duplication.threshold=0.85
chekr run --param review.enabled=true
chekr run --param review.options='{"strict":true}'
```

## Profiles

Profiles hold reusable execution and output settings:

```js
profiles: {
  review: {
    failFast: false,
    grouping: "auto",
    format: "terminal",
    params: {
      "no-raw-colors": { message: "Use a semantic token" },
    },
  },
}
```

Fields:

- `failFast`: stop after the first failed or errored checker.
- `grouping`: automatic, disabled, or an explicit grouping dimension.
- `format`: `agent` or `terminal`.
- `params`: checker-name-to-parameter overrides.

## Invocations

Invocations select checkers, target modes, a profile, and parameter overrides:

```js
invocations: {
  review: {
    profile: "review",
    checkers: ["no-raw-colors", "no-debugger"],
    targets: { source: "changed" },
    params: {
      "no-raw-colors": { message: "Use a token before commit" },
    },
  },
}
```

Run an invocation by name:

```bash
chekr run review
```

Without an invocation, every registered checker runs in declaration order. An explicit empty checker selection is a successful no-op.

## Grouping

```ts
type GroupingConfig =
  | "auto"
  | "none"
  | { by: "rule" | "fixStrategy" | "checker" | "severity" };
```

Automatic grouping is deterministic. It evaluates shared checker/rule/fix strategy, file overlap, severity compatibility, and occurrence volume. Groups contain issue IDs only.

## Run options

Programmatic options override config values:

```js
await run({
  cwd: process.cwd(),
  invocation: "review",
  checkers: ["no-debugger"],
  targets: { source: "staged" },
  params: { "no-debugger": { message: "Remove debugger" } },
  failFast: true,
  grouping: { by: "rule" },
  format: "agent",
});
```

## Validation rules

CHEKR rejects:

- unknown config fields;
- unknown target/checker/profile/invocation references;
- duplicate checker names in an invocation selection;
- invalid target modes;
- invalid grouping or output formats;
- registration/module name mismatches;
- unknown checker parameters;
- malformed checker descriptors and results.
