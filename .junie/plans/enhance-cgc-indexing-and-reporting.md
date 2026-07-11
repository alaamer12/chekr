---
sessionId: session-260711-223559-kole
---

# Requirements

### Overview & Goals
The goal is to enhance the experimental Code Graph Context (CGC) indexing system to handle large-scale projects more robustly. This includes implementing automatic staleness detection, schema versioning to prevent crashes after updates, and professional reporting for both human users and automated systems.

### Scope
- **Incremental Auto-Indexing**: Leverage existing incremental logic but add safety checks.
- **Staleness Detection**: Handle graph obsolescence due to schema changes or prolonged inactivity.
- **Professional Reporting**: Enhance CLI output for large projects and add machine-readable (JSON) status reporting.

### User Stories
- As a developer on a large project, I want the system to automatically detect when my index is too old so that I don't get inaccurate results.
- As a DevOps engineer, I want to query the indexing status in JSON format so that I can monitor index health in CI/CD pipelines.
- As a user, I want the indexer to handle breaking changes in the engine automatically without me having to manually reset the graph.

# Technical Design

### Current Implementation
The current indexing system supports incremental updates based on file hashes and git commit tracking. However, it lacks:
- Automatic schema validation (if the graph structure changes in code, the DB might crash).
- Time-based staleness detection.
- Machine-readable status output.

### Proposed Changes
- **Schema Validation**: Store `SCHEMA_VERSION` in the graph manifest. On startup, if the version mismatches, trigger a full rebuild.
- **Stale Threshold**: Introduce a configuration option `staleThresholdMs`. If the graph hasn't been updated for longer than this period, mark it as stale.
- **JSON Reporting**: Add `--json` support to `chekr index --status`.
- **Large Project Reporting**: Enhance the `index` command output to show a more detailed breakdown of graph health (nodes, edges, size, last update).

### Architecture Diagram
```mermaid
graph TD
    CLI[CLI Command Index] --> Engine[Graph Engine]
    Engine --> Manifest[Manifest Management]
    Manifest --> VersionCheck[Schema Version Check]
    Manifest --> StaleCheck[Stale Threshold Check]
    Engine --> Diff[Incremental Diff Logic]
    Diff --> Reindex[Batch Indexer]
    Reindex --> GraphDB[(LadybugDB)]
    CLI --> Reporter[Status Reporter]
    Reporter --> JSON[JSON Output]
    Reporter --> Pretty[Styled Terminal UI]
```

### Key Decisions
- **Auto-Rebuild on Schema Mismatch**: When the schema version changes, a full rebuild is the safest and most transparent path for the user.
- **Opt-in Stale Check**: We will default to a 7-day threshold but allow users to disable or adjust it in `chekr.config.js`.

# Testing

### Validation Approach
I will verify the changes by simulating schema version changes and long inactivity periods to ensure the auto-rebuild logic triggers correctly.

### Key Scenarios
- **Schema Upgrade**: Bump `SCHEMA_VERSION` manually and verify that the next `chekr index` run performs a full reset and rebuild.
- **JSON Status**: Run `chekr index --status --json` and verify the output is valid JSON containing all expected fields.
- **Staleness**: Set a very short `staleThresholdMs` in a test config and verify the system reports the index as stale.

# Delivery Steps

### ✓ Step 1: Implement Schema Versioning and Auto-Invalidation
Introduce a `SCHEMA_VERSION` check to automatically detect and handle breaking changes in the graph structure.

- Update `packages/cli/src/lib/core/graph/engine.js` to store and verify `schemaVersion` in the database manifest.
- Implement logic in `runIndex` to force a full re-index if the manifest version doesn't match the current `SCHEMA_VERSION`.
- Add a migration warning to the user when a schema mismatch is detected.

### ✓ Step 2: Implement Inactivity-Based Staleness Detection
Add configuration and logic to detect when the graph is stale due to inactivity.

- Update `CGC_DEFAULTS` in `packages/cli/src/lib/core/graph/index.js` to include `staleThresholdMs` (defaulting to 7 days).
- Implement a check in `runIncrementalIndex` that compares `lastIndexedAt` with the current time.
- If the threshold is exceeded, prompt the user or automatically trigger a full re-index based on configuration.

### ✓ Step 3: Enhance Reporting and JSON Support
Enhance the reporting capabilities for large projects and automated tools.

- Add a `--json` flag to the `index` command in `packages/cli/src/cli/command-registry.js`.
- Update `printStatus` in `packages/cli/src/commands/index.js` to support JSON output for easier integration with scripts.
- Improve the visual status report to include more detailed information about graph health and size for very large codebases.