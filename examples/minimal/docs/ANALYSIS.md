# Analysis Recording System

Chekr includes a built-in analysis recording system that tracks performance metrics, success rates, and configuration details for every run. This data is stored securely to prevent tampering and can be used for historical reporting, performance auditing, and debugging.

## Features

- **Secure Storage**: Analysis data is encrypted using `aes-256-gcm` (Authenticated Encryption) and stored in `.chekr-analysis`.
- **Atomic Writes**: Prevents data corruption by writing to a temporary file first and then performing an atomic rename.
- **Robust Metrics**: Tracks files checked, passes, failures, violations, ignored files, and duration.
- **Sub-checker Support**: Records recursive analysis for sub-checkers, including their specific configurations.
- **Configuration Persistence**: Saves the exact resolved configuration used for each step and sub-step.
- **Graceful Interruption**: Automatically flushes recorded metrics even if the session is interrupted (e.g., Ctrl+C).

## CLI Commands

### `chekr analysis` (alias: `analyze`)
Display historical metrics for recent runs.

```bash
# Show summary of recent runs
chekr analyze

# Show history for a specific step
chekr analyze check_hello

# Show full details for the last run (including sub-checkers and configs)
chekr analyze --last-run

# Limit the number of records shown
chekr analyze --limit 10
```

### `chekr analysis prune`
Manage your analysis history.

```bash
# Delete all history
chekr analysis prune all

# Delete history for a specific step
chekr analysis prune check_hello
```

### `chekr analysis export`
Export your history to a standard JSON file for external processing.

```bash
chekr analysis export reports/history.json
```

## Metrics Recorded

For each step and sub-checker:

| Metric | Description |
|--------|-------------|
| `stepId` | Unique identifier for the check (e.g., `check_hello`). |
| `stepNumber` | The order in which the step was executed. |
| `status` | `pass`, `fail`, or `skip`. |
| `timestamp` | ISO 8601 execution time. |
| `duration` | Total execution time in milliseconds. |
| `filesChecked` | Total number of files within the scope of the step. |
| `passCount` | Number of files with zero violations. |
| `failCount` | Number of files with at least one violation. |
| `ignoreCount` | Number of files suppressed via `@chekr-ignore` or markers. |
| `totalViolations` | Sum of all rule violations found. |
| `config` | The resolved configuration object used for that specific run. |

## Detailed History in Step View

You can also see the last 5 analysis records for a specific step using the `step` command:

```bash
chekr step check_hello --details
```

This view includes a table of historical performance and aggregate statistics like overall success rate and average duration.
