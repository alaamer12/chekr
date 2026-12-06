# Checker Authoring

A CHEKR checker is a JavaScript module that default-exports `defineChecker(...)`.

## Minimal checker

```js
// .chekr/checks/no-debugger.js
import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "no-debugger",
  description: "Reject debugger statements",
  run({ files }) {
    const issues = [];

    for (const file of files) {
      if (file.status !== "present") continue;

      file.text.split("\n").forEach((line, index) => {
        if (!/\bdebugger\s*;/.test(line)) return;

        issues.push({
          issueId: "debugger-statement",
          rule: "no-debugger",
          message: "Remove the debugger statement",
          severity: "error",
          fixStrategy: "remove-debugger",
          occurrences: [{ file: file.path, line: index + 1 }],
        });
      });
    }

    return { issues };
  },
});
```

Register it explicitly:

```js
checkers: {
  "no-debugger": {
    module: "./.chekr/checks/no-debugger.js",
    target: "source",
  },
}
```

## Descriptor fields

| Field | Required | Meaning |
|---|---|---|
| `name` | yes | Canonical checker name; must match its registration key |
| `description` | yes | Human-readable purpose |
| `parameters` | no | Accepted parameter definitions |
| `prepare` | no | Build checker-owned optimization state |
| `run` | yes | Execute the checker |
| `dispose` | no | Release prepared state |

Unknown descriptor fields are errors.

## Parameters

```js
parameters: {
  threshold: {
    type: "number",
    default: 0.85,
    description: "Minimum similarity score",
    validate(value) {
      if (value < 0 || value > 1) throw new Error("threshold must be between 0 and 1");
    },
  },
}
```

Types are `string`, `number`, `boolean`, and `json`.

Parameter resolution order:

```text
checker default
  -> registration params
  -> profile params
  -> invocation params
  -> CLI/programmatic params
```

Unknown keys fail before execution. Custom validators receive the final value.

## Run input

```ts
{
  cwd: string;
  files: readonly FileSnapshot[];
  params: Record<string, unknown>;
  prepared: unknown;
  signal: AbortSignal;
  progress(update: ProgressUpdate): void;
  cache: CheckerCache;
}
```

### File snapshots

```ts
{
  path: string;
  text: string | null;
  status: "present" | "deleted" | "unreadable";
  changed: boolean;
  contentHash: string | null;
}
```

- Paths are relative to the target root.
- Existing files are read once and shared across checkers.
- Deleted and unreadable files remain visible.
- `changed` is true for changed/staged target modes.

### Progress

```js
progress({ phase: "compare", completed: 20, total: 100 });
```

Progress is optional and reaches stderr only when the CLI runs with `--progress`.

### Cancellation

```js
signal.throwIfAborted();
```

Checkers should poll the signal between files, batches, or expensive pair iterations. CHEKR cannot forcibly stop arbitrary synchronous checker code.

### Cache

```js
const cached = await cache.get("normalized-functions");
if (cached) return cached;

const result = buildIndex(files);
await cache.set("normalized-functions", result);
return result;
```

The cache is scoped by CHEKR to checker identity/version, resolved parameters, target, and target fingerprint. The checker owns keys and replay rules. Cache failure does not fail the checker.

## Lifecycle

```js
export default defineChecker({
  name: "duplication",
  description: "Find duplicated function bodies",
  async prepare({ files, signal }) {
    signal.throwIfAborted();
    return { index: buildIndex(files) };
  },
  async run({ files, prepared, params, signal, progress }) {
    return { issues: compare(prepared.index, files, params, signal, progress) };
  },
  async dispose(prepared) {
    prepared.index.clear();
  },
});
```

`dispose` runs in `finally`, including when `run` throws or the run is cancelled.

## Checker result

```ts
{
  issues: Issue[];
  diagnostics?: Diagnostic[];
  stats?: Record<string, unknown>;
}
```

Returned issues are validation failures. Thrown exceptions and malformed results are checker errors. Later checkers continue unless fail-fast is enabled.

Diagnostics are for non-fatal conditions:

```js
diagnostics: [{
  code: "unreadable-file",
  message: "File could not be read",
  file: "src/broken.js",
}]
```

Stats are checker-defined metrics:

```js
stats: {
  functionsFound: 120,
  pairsCompared: 3400,
}
```

## Logical issues

```ts
{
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

### Identity

Use a stable `issueId` when multiple occurrences belong to one logical problem.

```js
{
  issueId: "raw-color",
  // ...
}
```

Returning `issueId: "raw-color"` from ten files creates one issue with ten occurrences.

Different problems need different IDs:

```js
issueId: `duplication:${functionA.id}|${functionB.id}`
```

If `issueId` is omitted, CHEKR derives a conservative fallback from checker name, rule, exact message, fix strategy, and severity.

Conflicting metadata under the same explicit ID is an error.

### Occurrences

```ts
{
  file: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  role?: string;
  functionName?: string;
  snippet?: string;
  metadata?: Record<string, unknown>;
}
```

Occurrences are deduplicated by their complete normalized tuple.

### Relational issues

A finding may depend on two or more locations. Mark both occurrences and suppress the whole issue if either location is ignored:

```js
{
  issueId: "duplication:a|b",
  suppressWhen: "any-occurrence",
  occurrences: [
    { file: "a.ts", line: 10, endLine: 20, role: "A", functionName: "loadA" },
    { file: "b.ts", line: 30, endLine: 40, role: "B", functionName: "loadB" },
  ],
}
```

## Inline suppression

CHEKR supports same-line typed directives:

```js
const color = "#ffffff"; // @chekr-ignore no-raw-colors
debugger; // @chekr-ignore all
```

Selectors:

- `all`
- checker name
- issue ID

Default behavior removes suppressed occurrences while keeping an issue with remaining active occurrences. `suppressWhen: "any-occurrence"` suppresses the entire relational issue when any occurrence is ignored.

Legacy block-ignore directives are not supported in vNext.

## Multi-file modules

A checker may be a directory:

```text
.chekr/checks/no-debugger/
  index.js
  helpers.js
```

Register the directory path:

```js
module: "./.chekr/checks/no-debugger"
```

`index.js` must contain the default `defineChecker(...)` export. Helper modules can be imported normally.

## Validation checklist

Before shipping a checker:

1. Give it a stable name and useful description.
2. Declare every accepted parameter.
3. Handle deleted and unreadable snapshots explicitly.
4. Return structured diagnostics for partial analysis.
5. Use stable issue IDs for repeated or relational findings.
6. Include enough occurrence data for an agent to fix the problem.
7. Poll cancellation during expensive work.
8. Release prepared state in `dispose`.
9. Keep optimization and validation logic inside the checker module.
