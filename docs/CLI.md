# CLI Reference

## Synopsis

```bash
chekr run [invocation] [options]
chekr list [options]
chekr validate [options]
chekr init [--force]
chekr --help
chekr --version
```

## `run`

Runs the selected invocation or every registered checker in declaration order.

```bash
chekr run
chekr run review
chekr run --changed
chekr run --staged
chekr run --fail-fast
chekr run --format agent
```

### Options

| Flag | Meaning |
|---|---|
| `--config <path>` | Load an explicit config file |
| `--param <checker.parameter=value>` | Override a declared checker parameter |
| `--path <path>` | Override the working directory |
| `--changed` | Use changed-target selection |
| `--staged` | Use staged-target selection |
| `--fail-fast` | Stop after the first failed or errored checker |
| `--group-by <mode>` | Grouping override |
| `--format <agent\|terminal>` | Output renderer |
| `--progress` | Emit progress events to stderr |

`--group-by` accepts:

```text
auto
none
rule
fixStrategy
checker
severity
```

Parameter values are coerced using the checker's declared type. JSON parameters must be valid JSON text.

### Output

- Non-TTY stdout defaults to compact, single-line agent JSON.
- TTY stdout defaults to the terminal renderer.
- `--format agent` forces agent JSON.
- `--format terminal` forces terminal output.
- Progress uses stderr and appears only with `--progress`.
- Errors use stderr.
- Agent stdout is not mixed with progress or terminal formatting.

### Result status

- `passed`: no active issues and no checker errors.
- `failed`: active issues or checker errors exist.
- `cancelled`: the run was aborted.

Fail-fast records checkers that did not start as `skipped` with `reason: "fail-fast"`.

## `list`

Loads configuration and checker descriptors without resolving targets or running checks.

```bash
chekr list
chekr list --config ./config/chekr.js
```

Output includes checker names, descriptions, target registrations, and declared parameters.

## `validate`

Validates configuration and checker descriptors without running checks.

```bash
chekr validate
chekr validate --config ./config/chekr.js
```

Validation covers:

- config shape and references;
- module loading and descriptor contracts;
- registration/module name matching;
- parameter definitions and configured values.

## `init`

Scaffolds a minimal project:

```text
chekr.config.js
.chekr/checks/example.js
```

```bash
chekr init
chekr init --force
```

`--force` overwrites existing scaffold files. Without it, existing files are preserved and reported.

## Global flags

| Flag | Meaning |
|---|---|
| `--help` | Show global or command help |
| `--version` | Print the installed CHEKR version |

Unknown commands, options, invocations, targets, profiles, checkers, and parameters are usage errors.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Passed or explicit no-op |
| `1` | Findings or checker errors |
| `2` | Configuration, target, module-load, or usage error |
| `130` | Cancelled |

## Examples

Run only changed source files with fail-fast:

```bash
chekr run review --changed --fail-fast
```

Override a checker parameter:

```bash
chekr run --param no-raw-colors.message="Use a semantic token"
```

Force machine output:

```bash
chekr run --format agent > chekr-report.json
```

Use terminal output with progress:

```bash
chekr run --format terminal --progress
```
