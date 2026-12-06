# Packages

CHEKR vNext ships one installable package:

| Package | Purpose |
|---|---|
| `@chekr/cli` | `chekr` executable, side-effect-free programmatic API, checker contracts, engine, and reporters |

Engine, configuration, targets, result model, reporters, and CLI code live under `packages/cli/src/`. Public declarations ship from `packages/cli/types/`.

There is no separate `@chekr/core`, `@chekr/helpers`, `@chekr/utils`, or `@chekr/types` package in vNext.
