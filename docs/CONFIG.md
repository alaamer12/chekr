# chekr — Configuration Reference (v2)

Config is **`chekr.config.js` only** (no JSON). Types: `npm install -D @chekr/types` or copy `types/chekr.config.d.ts`.

---

## Resolution layers

```
ENGINE_DEFAULTS  →  chekr.config.js  →  CLI flags
```

CLI always wins. Per-step config merges global + `steps[].*` + CLI step filters.

---

## Example

```js
// chekr.config.js
/** @type {import('chekr').ChekrConfig} */
export default {
  checksDir: "./.chekr/checks",
  fixesDir: "./.chekr/fixes",
  include: ["**/*.{ts,tsx,js,jsx}"],
  exclude: ["**/*.stories.*", "**/*.test.*"],
  gitignore: ".gitignore",   // null to disable
  scanPath: ".",
  bail: true,
  parallel: true,
  concurrency: 4,
  ignoreMarker: "@chekr-ignore",
  reporter: "default",
  reportFile: null,
  verbose: false,
  cache: true,
  cacheDir: ".chekr-cache",
  cgc: {
    persistDir: ".chekr-graph",
    autoIndex: true,
    staleThresholdMs: 7 * 24 * 60 * 60 * 1000, // 7 days
  },
  steps: [
    {
      id: "check_raw_colors",
      step: 1,
      description: "No raw color strings",
      include: ["src/**/*.{tsx,ts}"],
      enabled: true,
    },
    {
      id: "check_architecture",
      subCheckers: [{ id: "check_import_boundaries" }],
      parallel_family: true,
    },
  ],
};
```

---

## Options

| Field | Default | Description |
|-------|---------|-------------|
| `checksDir` | `./.chekr/checks` | Directory of `check_*.js` rules |
| `fixesDir` | `./.chekr/fixes` | Directory of `fix_*.js` fixers |
| `include` | `**/*.{js,jsx,ts,tsx}` | Glob include patterns |
| `exclude` | `[]` | Glob exclude patterns |
| `gitignore` | `null` | Path to ignore file, or `null` |
| `scanPath` | `.` | Root path to scan |
| `scanMode` | `full` | Scan mode: `full`, `changed`, or `staged` |
| `bail` | `true` | Stop after first failing step |
| `parallel` | `true` | Parallel file processing |
| `concurrency` | `4` | Max parallel workers |
| `subCheckers` | `[]` | Nested check family definitions |
| `parallel_family` | `false` | Run sub-checkers in parallel |
| `marketplace` | `null` | Marketplace settings (`{ repository, branch }`) |
| `analysis` | `{}` | Data retention and aggregate settings |
| `ignoreMarker` | `@chekr-ignore` | Source ignore marker; typed inline selectors are preferred and block markers are [DEPRECATED] |
| `reporter` | `default` | `default`, `json`, or `compact` |
| `reportFile` | `null` | Optional report output path |
| `verbose` | `false` | Verbose reporting |
| `cache` | `true` | Enable result cache |
| `cacheDir` | `.chekr-cache` | Cache directory |
| `cgc` | `null` | Code Graph Context settings (see below) |
| `steps` | auto-discover | Ordered step list with per-step overrides |

---

## Code Graph Context (cgc)

CGC enables relationship analysis by building a persistent graph of your codebase.

| Field | Default | Description |
|-------|---------|-------------|
| `persistDir` | `.chekr-graph` | Directory where the graph database is stored |
| `autoIndex` | `false` | If `true`, runs indexing automatically during `chekr run` |
| `staleThresholdMs` | `604800000` | Max age (7 days) before the index is considered stale and rebuilt |
| `include` | global `include` | Override patterns for files to be indexed |
| `exclude` | global `exclude` | Override patterns for files to be excluded from indexing |

---

## Ignore directive migration

Use `// @chekr-ignore <selector>` (or the equivalent JSX/block comment form) on the violating line. Selectors are step IDs, positive step numbers, `all`, or space/comma-separated combinations. [DEPRECATED] Legacy `-start`/`-end` blocks remain functional during migration but emit deprecation diagnostics.

---

## Per-step overrides

Each `steps[]` entry may override: `include`, `exclude`, `gitignore`, `extensions`, `scope`, `ignoreMarker`, `bail`, `concurrency`, `enabled`, `options`, `config`, `name`, `description`, and `subCheckers`.

| Field | Description |
|-------|-------------|
| `extensions` | File extensions to include (e.g. `['.tsx']`) |
| `scope` | Path prefixes to limit file scope |
| `options` | Record of arbitrary check options |
| `config` | Rule-declared configurable constants |

Step `id` must match the check filename: `check_raw_colors.js` → `id: "check_raw_colors"`.

---

## gitignore

When set (e.g. `".gitignore"`), candidate files are filtered using the [`ignore`](https://www.npmjs.com/package/ignore) package — same semantics as Git.

CLI: `--gitignore <path>` or `--no-gitignore`.

---

## Zero-config

Drop `check_*.js` files in `.chekr/checks/` and run:

```bash
chekr run
```

No config file required.
