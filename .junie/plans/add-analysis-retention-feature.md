---
sessionId: session-260711-140501-tqfk
---

# Requirements

### Overview & Goals
The `chekr` analysis history currently grows indefinitely, potentially leading to performance issues and huge files.
This plan introduces:
1.  **Automated Data Retention**: Configurable limits (time-based or count-based) for keeping detailed run history, while persisting aggregate metrics.
2.  **Manual Management**: A new CLI command `chekr analysis prune` to clean up history on demand.

### Scope
- **In Scope**: New `analysis` config block, logic to maintain aggregates while pruning run data, `chekr analysis prune` CLI command, documentation updates.
- **Out of Scope**: Storing analysis in an external database (keep it JSON-based).

### User Stories
- As a user, I want to automatically discard run history older than 30 days to save space.
- As a user, I want to keep aggregate statistics (like "total runs" or "success rate") even after old runs are deleted.
- As a user, I want to manually prune specific steps or all analysis data.

# Technical Design

### Current Implementation
- Analysis data is stored in `.chekr-analysis`.
- `AnalysisRecorder` handles writing run data to this file.
- `analysisCommand` computes aggregations (avg duration, pass/fail rates) dynamically by reading the full history.

### Key Decisions
- **Aggregation Persistence**: Since pruning will delete raw data, we will introduce a `snapshots` field in `.chekr-analysis` to store historical aggregates, ensuring stats remain accurate over time.
- **Config Structure**: 
  ```js
  analysis: {
    retention: { maxDays: 30, maxRecords: 1000 },
    keepAggregates: true
  }
  ```
- **Pruning Strategy**: The `AnalysisManager` will load the JSON, calculate incremental updates for aggregates, filter out expired/exceeded records, and save the result.

### Proposed Changes
- **New Service**: `packages/cli/src/lib/analysis-manager.js`.
- **CLI**: Update `analysis.js` to handle `prune` subcommand with logic delegation.
- **Storage**: Update `.chekr-analysis` schema to include `{ runs: [], aggregates: {...} }`.

### Architecture Diagram
```mermaid
graph LR
  CLI[CLI Command] --> AM[AnalysisManager]
  Runner[Runner Process] --> AM
  AM --> Storage[(.chekr-analysis)]
  
  subgraph Pruning Logic
    AM --> Calc[Calculate Aggregates]
    Calc --> AM
    AM --> Filter[Filter Old Runs]
    Filter --> AM
  end
```

### File Structure
- `types/chekr.config.d.ts` (Modified)
- `packages/cli/src/lib/analysis-manager.js` (New)
- `packages/cli/src/commands/analysis.js` (Modified)

# Delivery Steps

### ✓ Step 1: Implement AnalysisManager service
Implement retention and aggregation logic in `AnalysisManager`.
- Create `AnalysisManager` to handle reading/writing and pruning of `.chekr-analysis`.
- Implement `prune(criteria)` method for manual pruning (step selector, etc).
- Implement `applyRetentionPolicy(config)` for automatic background pruning.
- Add "Aggregate Snapshot" support so that aggregations persist after raw runs are deleted.
- Integrate `AnalysisManager` into `AnalysisRecorder.flush()`.

### ✓ Step 2: Update configuration types and schema
Update configuration schema and types.
- Add `analysis` object to `types/chekr.config.d.ts`.
- Update `types/schema.zod.js` to include the new config structure.
- Add validation logic to `packages/cli/src/lib/config/index.js`.

### ✓ Step 3: Implement CLI command `chekr analysis prune`
Implement the new CLI command `chekr analysis prune`.
- Update `packages/cli/src/commands/analysis.js` to delegate pruning to `AnalysisManager`.
- Ensure selector support (`all`, step name, ID).
- Add confirmation prompt or `--force` flag for destructive operations.

### * Step 4: Documentation and verification
Documentation and verification.
- Document `analysis` config in `docs/CONFIG.md`.
- Document `chekr analysis prune` in `docs/CLI.md`.
- Verify the pruning logic and aggregation retention with a test script.