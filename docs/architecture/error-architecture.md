# Error Architecture & Handling Conventions — CHEKR (`@chekr/cli`)

> **Scope:** Error contracts, warning taxonomy, structured `{DOMAIN_PREFIX}-{NNN}` codes, segregated 4-part payloads, zero-leakage gates, and factory discipline for `@chekr/cli` — covering both internal engine faults and external user/agent violations.
> **Philosophy:** Explicit failure contracts, strict separation between internal diagnostics and external actionable guidance, and zero secret or technical-trace leakage.

---

## 1. Error Contract Philosophy

**Chosen Contract Paradigm:** **Model C — Three-Contract Taxonomy (Throw / Result / Neither)**

| Operational Category | Expected Failure Behavior | Handling Mechanism | Boundary Supervisor |
|---|---|---|---|
| **Fatal / Unrecoverable (Startup, Config, Usage, Override Conflict)** | Immediate stop before execution (`exitCode: 2`) | Throw `ChekrError` from domain factory (`src/errors/catalog.js`) | Top-level CLI (`src/cli/execute.js`) or programmatic `run()` caller |
| **Expected Operational Rejection & External Violations** | Isolated structured record (`exitCode: 1`) | Structured `Result` (`ok`/`err`), canonical `issues[]`, and isolated `errors[]` per checker | Execution pool & unit supervisor (`src/core/workers/run-unit.js`, `pool.js`) |
| **Optional Side-Effect / Non-Fatal Advisory (Warnings)** | Logged warning without altering pass/fail (`exitCode: 0`) | Best-effort `createWarning(...)` collected into `result.warnings[]` and `result.diagnostics[]` | Cache (`CAC-001`), override composition (`OVR-004`), suppression parser (`SUP-101..105`) |

### Internal vs External Origin Classification

Every error and warning explicitly stamps `origin`:
- **`internal`:** Faults owned by CHEKR itself (worker/subprocess crash `RUN-004`, internal TS transpiler failure `TSL-001`, cache I/O warning `CAC-001`).
- **`external`:** Faults or violations originating from user/agent inputs, configuration, checker scripts, or scanned code (CLI usage `CLI-*`, config/contract errors `CFG-*`/`CTR-*`, override collisions `OVR-*`, checker runtime/malformed return `RUN-001`/`RUN-002`, suppression syntax `SUP-*`, and code findings `VIO-001`).

---

## 2. Structured Error & Warning Representation (Payload Shape)

**Chosen Payload Shape:** **Option 3 — Segregated 4-Part Payload (`code` / `internalMessage` / `externalMessage` / `fixMessage`) + `origin` & `severity`**

```json
{
  "code": "OVR-002",
  "origin": "external",
  "severity": "error",
  "category": "override",
  "message": "Override conflict on "checker:no-raw-colors.params.mode" at equal specificity (5) between "cli:--param#1" and "cli:--param#2".",
  "externalMessage": "Override conflict on "checker:no-raw-colors.params.mode" at equal specificity (5) between "cli:--param#1" and "cli:--param#2".",
  "fixMessage": "Remove one of the duplicate overrides on "mode" or move the intended winner to a higher-specificity layer (e.g. invocation or CLI).",
  "context": {
    "scope": "checker:no-raw-colors.params",
    "field": "mode",
    "specificity": 5,
    "layerA": "cli:--param#1",
    "layerB": "cli:--param#2"
  }
}
```

### Invariants

1. **Zero Information Leakage:** `serializeError(..., { includeInternal: false })` is the mandatory default on all external boundaries (`stdout` Agent JSON, `terminal` reporter, non-debug CLI `stderr`). `internalMessage`, `causeChain`, and raw `stack` traces are emitted **only** when `--debug` or `CHEKR_DEBUG=1` is explicitly enabled.
2. **Secret Redaction Gate:** Every error message, internal trace, and `context` object passes through `redactSensitive()` / `redactText()` (`src/errors/core.js`) which scrubs sensitive keys (`secret`, `token`, `password`, `apiKey`, `privateKey`, `cookie`, `credential`, `authorization`) and known credential patterns (`ghp_*`, `sk-*`, `AKIA*`, `Bearer *`, PEM private keys).
3. **Actionable Self-Healing Feedback:** Every error and warning includes a `fixMessage` explaining how a human developer or AI agent can resolve the problem deterministically.
4. **Canonical Code Format:** All codes strictly match `/^[A-Z]{2,8}-\d{3}$/` and are enforced at `ChekrError` and `createWarning` construction time.

---

## 3. Organization & File Distribution

**Chosen Distribution Strategy:** **Centralized Leaf Error Module (`src/errors/`) with Domain-Grouped Factories**

```text
src/errors/
├── core.js       # ChekrError, createWarning, ok/err Result, redactSensitive, serializeError, aggregateErrors
├── catalog.js    # Authoritative ERROR_CATALOG + per-domain factory functions (CLI, CFG, CTR, OVR, LDR, TSL, TGT, RUN, CAC)
└── index.js      # Public barrel export (zero dependencies on contracts, model, core, cli, or reporters)
```

`src/errors/` is a strict **leaf layer** with zero imports from `contracts/`, `model/`, `core/`, `cli/`, `commands/`, or `reporters/`.

---

## 4. Machine-Readable Error & Warning Code Registry

Format: `{DOMAIN_PREFIX}-{NUMERIC_ID}`

| Code | Origin | Severity | Exit Code | Subsystem | Meaning |
|---|---|---|---|---|---|
| `CLI-001` | `external` | `error` | `2` | CLI | Invalid CLI usage, unknown option, or conflicting flags |
| `CLI-002` | `external` | `error` | `2` | CLI | Unknown CLI command |
| `CLI-003` | `external` | `error` | `2` | CLI | Invalid `--param` syntax, unknown parameter, or coercion error |
| `CLI-004` | `external` | `error` | `2` | CLI | `init` scaffold conflict or filesystem write failure |
| `CLI-005` | `external` | `error` | `130` | CLI | Run cancelled via `SIGINT` / `AbortSignal` |
| `CFG-001` | `external` | `error` | `2` | Config | Failed to load `chekr.config.js` / `chekr.config.ts` or missing default export |
| `CFG-002` | `external` | `error` | `2` | Config | Invalid configuration schema or option type |
| `CFG-003` | `external` | `error` | `2` | Config | Unknown target, profile, invocation, checker, or child reference |
| `CTR-001` | `external` | `error` | `2` | Contracts | Invalid `defineChecker` descriptor contract |
| `CTR-002` | `external` | `error` | `2` | Contracts | Invalid or undeclared checker parameter value |
| `CTR-003` | `external` | `error` | `2` | Contracts | Config registration key does not match checker descriptor `name` |
| `OVR-001` | `external` | `error` | `2` | Override | Duplicate additive contribution at equal specificity |
| `OVR-002` | `external` | `error` | `2` | Override | Same-specificity field collision between two override layers |
| `OVR-003` | `external` | `error` | `2` | Override | Override layer sets an undeclared field for the target scope |
| `OVR-004` | `external` | `warning` | `0` | Override | Stale override targeting an absent or disabled child/key (dropped & reported) |
| `OVR-005` | `external` | `error` | `2` | Override | Secret value or sensitive key rejected in configuration/override |
| `LDR-001` | `external` | `error` | `2` | Loader | Failed to import checker module or its local dependency graph |
| `LDR-002` | `external` | `error` | `2` | Loader | Checker entry module is missing a default export |
| `TSL-001` | `internal` | `error` | `2` | TS Loader | TypeScript transpilation failed |
| `TSL-002` | `external` | `error` | `2` | TS Loader | Unsupported non-erasable TypeScript syntax (`enum`, `namespace`, param properties) on Node fallback stripper |
| `TSL-003` | `internal` | `info` | `0` | TS Loader | TypeScript module loaded via fallback cache |
| `TGT-001` | `external` | `error` | `2` | Targets | Invalid target root, path traversal outside root, or invalid mode |
| `TGT-002` | `external` | `error` | `2` | Targets | Git target resolution failed or executed outside a Git work tree |
| `RUN-001` | `external` | `error` | `1` | Execution | Checker threw an unhandled exception during `run()` |
| `RUN-002` | `external` | `error` | `1` | Execution | Checker returned a malformed result payload |
| `RUN-003` | `external` | `error` | `1` | Execution | Checker `dispose()` hook failed |
| `RUN-004` | `internal` | `error` | `1` | Execution | Worker thread or child subprocess crashed or exited unexpectedly |
| `RUN-005` | `external` | `error` | `1` | Execution | Parent `prepare()` hook failed in a `relationship` family; children skipped |
| `SUP-101` | `external` | `warning` | `0` | Suppression | Missing selector after `@chekr-ignore` |
| `SUP-102` | `external` | `warning` | `0` | Suppression | Empty or invalid selector token in `@chekr-ignore` |
| `SUP-103` | `external` | `warning` | `0` | Suppression | Ambiguous whitespace-separated selectors in `@chekr-ignore` |
| `SUP-104` | `external` | `warning` | `0` | Suppression | Unsupported separator (`;` or `|`) in `@chekr-ignore` |
| `SUP-105` | `external` | `warning` | `0` | Suppression | Unsupported legacy block directive (`@chekr-ignore-start` / `-end`) |
| `CAC-001` | `internal` | `warning` | `0` | Cache | Best-effort cache read or write skipped due to I/O error |
| `VIO-001` | `external` | `error` | `1` | Violations | Active code violations reported in `result.issues[]` |

---

## 5. Aggregation, Flattening & Reporting

- **Parallel Aggregation:** During concurrent execution across `worker_threads` / `child_process`, each unit returns its own isolated `errors[]` and `warnings[]`. `src/core/engine.js` reassembles them in deterministic declaration order and sanitizes them through `aggregateErrors(..., { includeInternal: debug })`.
- **Causal Chain Flattening:** `flattenCauseChain(error)` walks `error.cause` cycles safely for `--debug` output and internal logs.
- **Reporter Separation:** `terminal.js` renders dedicated `ISSUES`, `ERRORS`, and `WARNINGS` sections with `[CODE]`, `(internal|external)` badge, `externalMessage`, and `Fix:` hint; `agent-json.js` emits `errors[]` and `warnings[]` cleanly in single-line JSON (`schemaVersion: 3`).
