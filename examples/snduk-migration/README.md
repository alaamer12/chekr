# Snduk checker migration example

This example migrates the 35 active checkers from the Snduk `.chekr/checks` suite to CHEKR vNext.

## What migrated

- Every active checker is registered explicitly in `chekr.config.js`.
- `.chekr/migrated/` contains thin `defineChecker` modules.
- `.chekr/checks/` preserves the original checker implementations and helper modules.
- `support/adapter.js` converts legacy return shapes into canonical issues and occurrences.
- `support/chekr-utils.js` provides the legacy ignore-line helper used internally by migrated checkers.
- `support/chekr-mesh.js` preserves the old mesh call surface while CHEKR vNext owns execution and caching.
- The function-duplication checker uses the faithful Babel-backed pipeline in `packages/cli/__fixtures__/duplication/`.

## Run

```bash
bun install
bunx chekr validate
bunx chekr run review --format agent
bunx chekr run review --format terminal
```

The sample intentionally contains eight findings across the migrated suite. A successful migration run has 35 checker results and zero checker errors.

## Migration pattern

1. Keep checker-specific analysis in the checker module or its sibling helpers.
2. Export one `defineChecker(...)` descriptor.
3. Accept resolved files, parameters, cancellation, progress, and cache from CHEKR.
4. Return logical issues with occurrences instead of flat legacy violations.
5. Let CHEKR own target resolution, suppression, grouping, rendering, and process exit behavior.
