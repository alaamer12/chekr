# Contributing

## Setup

```bash
bun install
```

The repository uses Bun for JavaScript tooling. Do not use npm, npx, yarn, or pnpm for repository commands.

## Commands

| Command | Purpose |
|---|---|
| `bun run lint` | Run Biome across the repository |
| `bun run lint:fix` | Apply Biome fixes |
| `bun run test:all` | Run the CLI Vitest suite |
| `bun run smoke` | Run the minimal example through the real binary |
| `bun run verify:pack` | Inspect the Bun package dry-run contents |
| `bun run verify` | Lint, tests, smoke, and package verification |

Typecheck is intentionally not part of the default verification path. Run it only when explicitly requested:

```bash
bun run typecheck
```

## Architecture

Read [internal/ARCHITECTURE.md](internal/ARCHITECTURE.md) before changing core behavior.

Dependency direction:

```text
cli -> core -> model
reporters -> model
```

Core must not import CLI logging, terminal formatting, `process.stdout`, or reporters.

## Public contracts

The frozen public contract lives in [packages/cli/types/contracts.d.ts](../packages/cli/types/contracts.d.ts).

Changes to these contracts require updating:

- runtime validation in `src/contracts/` and `src/core/config/`;
- engine and target integration;
- reporters and CLI;
- user documentation;
- contract and integration tests.

No backward-compatibility shims are added. Replace the old behavior directly and update the docs in the same change.

## Checker contract

Checker modules default-export `defineChecker(...)`. See [RULE_AUTHORING.md](RULE_AUTHORING.md).

Important invariants:

- registration key equals checker `name`;
- targets resolve once into immutable snapshots;
- checker results contain logical issues and occurrences;
- groups reference issue IDs and never copy findings;
- checker errors are distinct from validation failures;
- cancellation is run-local and cooperative;
- cache namespaces include checker, params, target, and target fingerprint.

## Testing

Focused test example:

```bash
bunx vitest run packages/cli/__tests__/model --config packages/cli/vitest.config.js
```

Test areas:

- authoring helpers and parameter precedence;
- target modes and Git behavior;
- issue identity, occurrence deduplication, and suppression;
- deterministic grouping;
- run-all, fail-fast, error isolation, and cancellation;
- checker cache namespace isolation;
- pure agent and terminal rendering;
- spawned CLI exit codes and stream purity;
- the multi-file duplication-checker fixture;
- minimal example and package contents.

Git-heavy tests create temporary local repositories. They do not use credentials or remote services.

## Documentation

User-facing changes must update:

- `README.md`;
- `docs/CONFIG.md`;
- `docs/CLI.md`;
- `docs/RULE_AUTHORING.md`;
- `examples/minimal/` when the scaffold or golden path changes.

Internal architecture changes must update `docs/internal/ARCHITECTURE.md` in the same change.

## Subagent work

For large changes:

1. Freeze shared contracts and package boundaries first.
2. Snapshot the exact base commit and uncommitted shared files.
3. Assign disjoint owned paths; no two agents write the same file.
4. Keep manifests, public contracts, architecture, integration, and destructive cutover main-owned.
5. Run agents in background waves under the harness concurrency cap.
6. Require exhaustive reports under `.subagents/`.
7. Integrate in dependency order and inspect actual diffs.
8. Finish with separate Standards and Spec & Quality review axes.

## Packaging

The installable package is `@chekr/cli`. It contains:

- `src/`;
- `types/`;
- `README.md`.

The package root is side-effect free. The executable is `src/bin.js`.

```bash
bun run verify:pack
```

The verification fails if legacy `src/lib`, `src/argv`, or the old `src/engine.js` entry is packaged.
