# chekr — CLI Reference (v2)

---

## Installation

```bash
bun add -D @chekr/cli
# or link from monorepo: bun ../../packages/cli/src/index.js
```

---

## Commands

### `chekr run`

Run all checks against source files.

```bash
chekr run
chekr run --changed
chekr run --staged
chekr run --no-bail
chekr run --pass
chekr run --keep-on
chekr run --reporter json
chekr run --report ./report.json
chekr run src/
```

**Flags:**

| Flag | Config patch |
|------|--------------|
| `--config <file>` | Load config from path |
| `--no-bail` | `{ bail: false }` |
| `--pass` | `{ bail: false }` |
| `--keep-on` | Ignore large diff abort |
| `--no-cache` | `{ cache: false }` |
| `--clear-cache` | Delete cache dir before run |
| `--concurrency N` | `{ concurrency: N }` |
| `--no-parallel` | `{ parallel: false }` |
| `--reporter <type>` | `{ reporter }` — `default`, `json`, `compact` |
| `--report <file>` | `{ reportFile }` |
| `--verbose` | `{ verbose: true }` |
| `--ignore-marker <s>` | `{ ignoreMarker }` |
| `--gitignore <path>` | `{ gitignore }` |
| `--no-gitignore` | `{ gitignore: null }` |
| `--checks-dir <path>` | `{ checksDir }` |
| `--fixes-dir <path>` | `{ fixesDir }` |
| `--changed` | `{ scanMode: 'changed' }` |
| `--staged` | `{ scanMode: 'staged' }` |
| `--skip a,b,c` | `{ skip: [...] }` |
| `--only a,b` | `{ only: [...] }` |
| `--include a,b` | `{ include: [...] }` |
| `--exclude a,b` | `{ exclude: [...] }` |
| `--ignore-path a,b` | Adds path/glob patterns to `{ exclude: [...] }` |
| `--steps a,b,c` | `{ stepOrder: [...] }` |
| `--disable <id>` | `{ disable: [...] }` |
| `--enable <id>` | `{ enable: [...] }` |
| `--cgc` | `{ experimental: { codeGraph: { enabled: true } } }` |
| `--no-cgc` | `{ experimental: { codeGraph: { enabled: false } } }` |
| `[path]` | `{ scanPath }` |

`--no-cgc` wins when both `--cgc` and `--no-cgc` are passed. Use them to A/B a
run with and without Code Graph Context.

> **`--cgc` trades recall for speed.** Checks that use the graph to prune their
> comparison space skip pairs of files the import graph shows as unrelated, and
> two files can be identical while being graph-unrelated. On the benchmark
> fixture this makes the duplication check 21.6x faster while reporting 70% of
> the findings. CGC is off by default for that reason — see
> `scratch/benchmark_results.md`.

Step filters accept a check ID, bare ID, configured name, or step number. See
[Per-step configuration](PER_STEP_CONFIGURATION.md) for selector precedence and
selector-scoped configuration overrides.

A `--<selector>.<KEY>=<value>` override whose selector matches no step aborts the
run with a config error — it is never silently ignored.

**Exit codes:** `0` pass, `1` fail

---

### `chekr list`

List discovered checks.

```bash
chekr list
```

### `chekr details <selector>` (or `--details`)

Show one step's ID, name, number, description, configuration values, defaults,
and override examples.

```bash
chekr details raw-colors
chekr --details 6
```

### `chekr step list`

List all steps with compact descriptions and configuration summaries. Long
values are truncated; use `--details` for a complete step view.

```bash
chekr step list
```

---

### `chekr validate`

Validate check/fix file naming and exports without running checks.

```bash
chekr validate
```

---

### `chekr init`

---

### `chekr index`

Build or update the Code Graph Context (CGC) index. This enables relationship-aware checks (e.g. "find unused exports across the repo").

```bash
chekr index
chekr index --status
chekr index --status --json
chekr index --reset
chekr index --full
```

**Flags:**

| Flag | Description |
|------|-------------|
| `--status` | Show graph statistics (nodes, edges, age, staleness) |
| `--json` | Output status in machine-readable JSON format |
| `--reset` | Delete the existing graph and rebuild from scratch |
| `--full` | Force a full re-index (even if incremental is possible) |

The index is automatically managed and supports incremental updates. It also includes automatic schema versioning and staleness detection (defaulting to 7 days).

---

### `chekr init`
Scaffold `.chekr/checks`, `.chekr/fixes`, and `chekr.config.js`.

```bash
chekr init
```

---

### `chekr prune <selector>`

Remove outdated or unreachable check results from the cache.

```bash
chekr prune
chekr prune --step <id>
```

---

### `chekr analysis [subcommand] [selector]`

View analysis history, export metrics, or prune recorded data.

```bash
chekr analysis           # View recent analysis history
chekr analysis all       # View all history
chekr analysis <step>    # View history for a specific step
chekr analysis prune     # Prune recorded history
chekr analysis export    # Export history to JSON
```

**Flags:**

| Flag | Description |
|------|-------------|
| `--analysis-file <f>` | Use a specific analysis file |
| `--last-run` | Show full analysis for the last run |
| `--limit <n>` | Limit number of records shown (default: 20) |

---

### `chekr install`

Install checks from the marketplace registry.

```bash
chekr install
chekr install <name>
```

---

### `chekr publish`

Publish local checks to the marketplace registry.

```bash
chekr publish
```

---

### `chekr fix`

Not yet implemented (post-MVP).

---

## Global flags

| Flag | Description |
|------|-------------|
| `-h`, `--help` | Show help |
| `-v`, `--version` | Show version |

---

## Examples

```bash
# Run all checks
chekr run

# Remove stale cache
chekr prune

# Only changed files
chekr run --changed

# JSON for CI
chekr run --reporter json --report ./chekr-report.json

# Pre-commit hook
chekr run --staged
```

