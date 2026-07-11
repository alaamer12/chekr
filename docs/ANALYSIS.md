# Analysis Recording System

Chekr records historical execution analysis for every step and sub-checker. The
recorded data supports performance review, debugging, auditing, and comparison
between runs.

## What is recorded

Each step execution records:

| Metric | Description |
| --- | --- |
| `stepId` | Unique step or sub-checker identifier. |
| `stepNumber` | Execution order of the step. |
| `name` | Display name of the step. |
| `status` | `pass`, `fail`, or `skip`. |
| `timestamp` | ISO 8601 execution timestamp. |
| `duration` | Execution time in milliseconds. |
| `filesChecked` | Files in scope for the step. |
| `passCount` | Files with no violations and no ignored result. |
| `failCount` | Files with one or more violations. |
| `ignoreCount` | Files suppressed by ignore directives or markers. |
| `totalViolations` | Total individual violations found. |
| `config` | Resolved configuration used for this execution. |
| `children` | Recursive analysis records for sub-checkers. |

Parent and child results are retained separately, while family summaries include
the relevant child metrics. Ignored files are not counted as passed files.

## Storage and integrity

Analysis history is stored in the project root as `.chekr-analysis`. The payload
is serialized and encrypted with `aes-256-gcm`, which provides authenticated
encryption: changes made outside Chekr cause integrity validation to fail rather
than silently changing reported metrics.

Writes are atomic. Chekr writes a temporary file and renames it into place only
after the complete encrypted payload has been written. This prevents a partial
write from replacing the last valid history.

## Viewing analysis

`analysis` and `analyze` are aliases:

```bash
# Show recent history
chekr analyze

# Filter history by step ID
chekr analyze check_hello

# Show the complete most recent run for every step
chekr analyze --last-run

# Show the most recent run for one step and its sub-checkers
chekr analyze check_hello --last-run

# Limit the number of historical records
chekr analyze --limit 10
```

The `--last-run` report includes nested sub-checkers, per-step metrics, and the
resolved configuration used by each step.

## Step details

Historical analysis is also available in the existing step details view:

```bash
chekr step check_hello --details
```

The view includes recent records and aggregate statistics such as success rate
and average duration. Empty history is reported without producing `NaN` or
`Infinity` values.

## Managing history

Prune selected history or all history:

```bash
# Remove records for one step
chekr analysis prune check_hello

# Remove all recorded analysis
chekr analysis prune all
```

Export decrypted history as standard JSON for external reporting:

```bash
chekr analysis export reports/history.json
```

The export contains the recorded run and nested step data, including resolved
configurations. Treat exported files as sensitive because they are not encrypted
by the export command.

## Interruptions and incomplete runs

When a run receives `SIGINT` (for example, from `Ctrl+C`), Chekr stops starting
new steps and flushes completed records before exiting. A step interrupted while
it is executing is not falsely recorded as passed; completed steps remain
available in history.

Counters are normalized to non-negative values, and aggregate calculations guard
against empty histories and zero denominators. This keeps reports valid when a
run has no files, only ignored files, or is interrupted before any step finishes.

## Configuration capture

The stored `config` is the resolved, effective configuration for that execution,
not merely the global configuration file. This makes per-step overrides and
sub-checker settings visible in `--last-run` reports and exported JSON.