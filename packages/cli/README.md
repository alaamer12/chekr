# @chekr/cli

CHEKR runs user-authored checker modules against user-selected targets and returns grouped, token-efficient feedback.

## Install

```bash
bun add -D @chekr/cli
```

## CLI

```bash
bunx chekr init
bunx chekr validate
bunx chekr run
```

## Programmatic API

```js
import { run } from "@chekr/cli";

const result = await run({ cwd: process.cwd() });
console.log(result.passed, result.issues);
```

Importing the package root has no side effects.

## Checker API

```js
import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "no-debugger",
  description: "Reject debugger statements",
  run({ files }) {
    return { issues: [] };
  },
});
```

See the repository documentation for configuration, target modes, issue identity, occurrences, grouping, lifecycle hooks, caching, and CLI behavior.
