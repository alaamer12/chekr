# Configuration

CHEKR configuration is code-first JavaScript or TypeScript. By default, CHEKR looks for `chekr.config.js` and falls back to `chekr.config.ts` (or loads any explicit `.js`/`.ts` file passed to `--config`). The file default-exports `defineConfig(...)`.

## Minimal configuration

```ts
// chekr.config.ts (or chekr.config.js)
import { defineConfig } from "@chekr/cli";

export default defineConfig({
  concurrency: "auto",
  isolation: "worker",
  targets: {
    source: {
      root: ".",
      include: ["src/**/*.{js,jsx,ts,tsx}"],
    },
  },
  checkers: {
    "no-debugger": {
      module: "./.chekr/checks/no-debugger.ts",
      target: "source",
    },
  },
});
```

## Layered Override Integrity & Precedence

All execution settings and checker parameters are composed through `src/core/config/compose-overrides.ts` governed by [Plugin & override architecture](architecture/plugin-architecture.md):

```text
specificity 0   checker / system defaults
specificity 1   root config & root checker registration params (inherited by children for declared keys only)
specificity 2   child registration overrides (checkers.<parent>.children.<child>)
specificity 3   profile overrides (parent at 3, parent/child at 3.5)
specificity 4   invocation overrides (parent at 4, parent/child at 4.5)
specificity 5   CLI / programmatic overrides (parent at 5, parent/child at 5.5)
```

Integrity invariants:
- **Loud Collision on Equal Specificity (`OVR-002`):** Setting the same field twice at the same specificity fails loudly naming both layers.
- **Zero Cross-Checker Leaking:** Parent parameters propagate only to keys explicitly declared on each child's `parameters` schema. Resolved `params` are deeply frozen.
- **Stale Overrides on Disabled Children (`OVR-004`):** Overriding parameters on a child disabled via `enabled: false` emits a structured warning instead of crashing or leaking.
- **No Secrets in Settings (`OVR-005`):** Keys named like credentials or values matching secret patterns are rejected at composition time.

## Targets & Glob Semantics

- `root` (default `.`), `mode` (`full` | `changed` | `staged`), `include`, `exclude`, `gitignore`.
- Omitting `include` matches all files; explicit `include: []` matches **zero files**.
- File reads execute with bounded concurrency (64 concurrent reads).
