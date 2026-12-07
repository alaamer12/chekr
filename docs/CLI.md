# CLI Reference

## Synopsis

```bash
chekr [run] [invocation] [options]
chekr list [options]
chekr validate [options]
chekr init [--ts] [--config <path>] [--force]
chekr --help | -h
chekr --version | -v
```

Omitting a subcommand defaults to `run` (for example, `chekr --changed` is equivalent to `chekr run --changed`).

## `run`

Runs the selected invocation or every registered checker (JS or TS, including enabled children) in declaration order, executing independent units in parallel and reassembling results deterministically.

### Options

| Flag | Meaning |
|---|---|
| `--config <path>` | Load an explicit config file (`.js` or `.ts`) |
| `--checker <name\|parent/child>` | Run only specific checker(s) or child checker(s) (repeatable) |
| `--param <checker.parameter=value>` | Override a declared checker or `parent/child` parameter (repeatable; duplicate keys at CLI level fail loudly with `OVR-002`) |
| `--path <path>` | Override the working directory |
| `--changed` | Use changed-target selection |
| `--staged` | Use staged-target selection |
| `--concurrency <n\|auto>` | Override parallel worker/process limit (default: `auto` = CPU parallelism) |
| `--isolation <worker\|process\|inline>` | Override execution isolation mode (default: `worker`) |
| `--fail-fast` | Stop after the first failed or errored checker |
| `--group-by <mode>` | Grouping override (`auto`, `none`, `rule`, `fixStrategy`, `checker`, `severity`) |
| `--format <agent\|terminal>` | Output renderer |
| `--progress` | Stream live execution tree progress to stderr |
| `--no-progress` | Disable live progress output on stderr |
| `--debug` | Include internal error diagnostics and flattened cause chains (also via `CHEKR_DEBUG=1`) |

### Output

- Non-TTY stdout defaults to compact, single-line agent JSON (`schemaVersion: 3`, including `errors[]` and `warnings[]`).
- TTY stdout defaults to the terminal renderer (summary banner, execution tree with `[js]`/`[ts]` badges, module docstrings and timings, grouped issues with code frames, structured `ERRORS`, and structured `WARNINGS`).
- Live progress streams immediately to `stderr` when `--progress` is passed or when `--format terminal` runs on a TTY stderr (unless `--no-progress` is set).
- Fatal errors format on `stderr` as `chekr [CODE] (origin): <externalMessage>` followed by `Fix: <fixMessage>`.

## `list`, `validate`, and `init`

- **`chekr list`:** Loads JS/TS checkers in declaration order showing `[js]`/`[ts]` badge, `familyType`, module docstrings, children, and parameters.
- **`chekr validate`:** Validates config schema, override composition integrity (`OVR-002`/`OVR-004`/`OVR-005`), JS/TS module loading, and checker contracts.
- **`chekr init [--ts] [--config <path>] [--force]`:** Scaffolds JS (`chekr.config.js` + `.chekr/checks/example.js`) or TypeScript (`--ts`: `chekr.config.ts` + `.chekr/checks/example.ts`).

## Global flags & Exit codes

| Flag | Meaning |
|---|---|
| `--config <path>` | Explicit config file path (`.js` or `.ts`; supported by `run`, `list`, `validate`, and `init`) |
| `--debug` | Enable internal error details and cause chains |
| `--help`, `-h` | Show global or command help |
| `--version`, `-v` | Print the installed CHEKR version |

| Code | Meaning |
|---|---|
| `0` | Passed or explicit no-op (non-fatal warnings may be present) |
| `1` | Active code violations (`VIO-001`) or checker/worker runtime errors (`RUN-*`) |
| `2` | Configuration (`CFG-*`), contract (`CTR-*`), override (`OVR-*`), loader (`LDR-*`/`TSL-*`), target (`TGT-*`), or CLI usage (`CLI-*`) error |
| `130` | Cancelled (`CLI-005`) |

See [Error architecture](architecture/error-architecture.md) for the complete `{DOMAIN}-{NNN}` code registry.
