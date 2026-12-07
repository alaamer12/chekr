# Plugin & Override Composition Architecture — CHEKR (`@chekr/cli`)

> Binding specification governing how CHEKR loads checker plugins (JS & TS) and composes multi-layer overrides (`defaults -> config -> child -> profile -> invocation -> CLI`) with strict integrity, provenance, and zero leaking.

- **Status:** agreed
- **Date:** 2026-12-07
- **Owner:** `@chekr/cli` Core Maintainers
- **Supersedes:** Ad-hoc last-wins parameter merging in vNext

---

## 1. Scope and Goals

- **Problem Solved:** Multi-layer configuration overrides (checker defaults, root registrations, parent-to-child inheritance, named profiles, named invocations, and CLI flags) silently drift, leak undeclared keys across sibling/child boundaries, or accept duplicate conflicting settings unless enforced by a single closed composition seam.
- **In Scope:** Checker plugin contract (`defineChecker`), parent/child families (`group` vs `relationship`), JS/TS module loading, and layered override composition (`src/core/config/compose-overrides.js`).
- **Out of Scope:** Remote unsigned plugin marketplaces, runtime code downloads from external URLs, and persistent secret stores.

---

## 2. Growth Axes and the Open/Closed (OCP) Gate

| Axis | Current count | Expected in a year | Who adds one | Seam |
|---|---|---|---|---|
| Checkers / Rules (JS or TS) | User-owned (`0..N`) | `10..100+` per repo | Repo maintainers / AI agents | New checker module + registration in `chekr.config.{js,ts}` |
| Child checkers in a family | `0..N` per parent | `2..20` per family | Checker author | Child descriptor in parent `children` (zero host edits) |
| Parameter definitions | `0..N` per checker | `1..15` per checker | Checker author | `parameters` map on `defineChecker` (zero host edits) |
| Override layers / scopes | `6` closed specificities | `6` (stable) | Host team | `OVERRIDE_SPECIFICITY` + `composeLayeredOverrides` |
| Execution isolation modes | `3` (`worker`, `process`, `inline`) | `3` (stable) | Host team | `ISOLATION_MODES` + `src/core/workers/pool.js` |

### OCP Growth Gate — Exact Files Changed per Extension

```text
Add checker N (JS or TS):     .chekr/checks/<name>.{js,ts} + chekr.config.{js,ts}
                              FORBIDDEN: any file in packages/cli/src/
Add child checker N:          parent checker module (+ optional child override in chekr.config.{js,ts})
                              FORBIDDEN: compose-overrides.js, resolve-run-config.js, reporters/
Add parameter N on checker:   checker's defineChecker({ parameters: { ... } })
                              FORBIDDEN: cli/parse-argv.js, core/config/, reporters/
Add override scope / layer:   src/core/config/compose-overrides.js + resolve-run-config.js + tests
                              (deliberate HOST change; callers never merge raw layers by hand)
```

---

## 3. Build-Time vs Runtime Decision

| Axis | Choice | Payload | Reason | Revisit when |
|---|---|---|---|---|
| Host Core, Contracts & Composition Seam | **build-time** | `src/contracts/`, `src/core/config/compose-overrides.js`, `src/errors/` | Closed host contract; prevents untrusted mutation of precedence or security gates | Never — host core remains closed |
| Checker Plugin Code (`.js`, `.mjs`, `.ts`, `.mts`) | **runtime (local repo only)** | User-supplied local ESM/TS checker modules registered explicitly in `chekr.config.{js,ts}` | CHEKR's product boundary is executing user-authored project rules in local repos/CI; no remote code fetch | If a signed third-party registry is ever added |
| Override Layers & Parameter Values | **runtime data** | Plain JSON/primitive values from `chekr.config.{js,ts}`, profiles, invocations, and `--param` | Users tune rules per branch/CI invocation without rebuilding `@chekr/cli` | Never |
| Defaults | **single-sourced** | Declared once on `defineChecker.parameters.<key>.default` or host defaults | Eliminates default drift between CLI help, `chekr list`, and runtime execution | Never |
| Secrets | **forbidden in settings** | Rejected at composition boundary (`OVR-005`) | Secrets belong in env vars / secret managers, never in config, cache keys, or reports | Never |

---

## 4. Composition, Specificity & Anti-Leak Laws

### Closed Specificity Ladder

| Specificity | Layer Name | Scope | May Add | May Patch |
|---|---|---|---|---|
| `0` | `default` | Global / Checker declared defaults | yes | no |
| `1` | `root-config` | `chekr.config.{js,ts}` root settings & root checker `params` (and inherited parent params) | yes | yes |
| `2` | `child-registration` | `checkers.<parent>.children.<child>` overrides | no | yes |
| `3` (`3.5` child) | `profile` | `profiles.<name>` settings & `params` (`parent` at `3`, `parent/child` at `3.5`) | no | yes |
| `4` (`4.5` child) | `invocation` | `invocations.<name>` settings & `params` (`parent` at `4`, `parent/child` at `4.5`) | no | yes |
| `5` (`5.5` child) | `cli` | CLI flags & programmatic `run()` options (`parent` at `5`, `parent/child` at `5.5`) | no | yes |
| `6` | `tie-breaker` | Explicit named resolution layer | no | yes |

### Anti-Leak & Integrity Laws

1. **Same Specificity, Same Field = Loud Failure (`OVR-002`):** Passing duplicate `--param checker.key=a --param checker.key=b` or two equal-specificity patches throws `OVR-002` naming both conflicting layers.
2. **Zero Cross-Scope / Cross-Checker Leaking:** `scopeParentLayerToChild(parentLayer, childParamDefs)` strips keys not declared on a child before composition; undeclared keys fail with `OVR-003` / `CTR-002`.
3. **Deep Immutability:** Resolved settings, `params`, and `provenance` are deeply frozen via `deepFreeze(...)`.
4. **Stale Overrides Are Non-Fatal (`OVR-004`):** Overrides targeting a child disabled via `enabled: false` are dropped and reported as structured warnings.
5. **Secret-Leak Rejection (`OVR-005`):** Sensitive key names and credential patterns fail closed before execution without echoing the secret.

---

## 5. Executable Conformance Checks

- [ ] No file in `src/` names a concrete user checker or repo-specific rule (Zero-Name Test).
- [ ] Every execution setting and parameter layer flows exclusively through `composeLayeredOverrides` (Single Seam).
- [ ] Two values for the same field at equal specificity throw `OVR-002` naming both layers.
- [ ] Secret-like keys or token values in config or `--param` throw `OVR-005` without echoing the secret.
- [ ] Parent parameters propagate only to children declaring those keys (Zero-Leak Test).
- [ ] Mutating `params` inside a checker throws `TypeError` in strict mode (Immutability Test).
- [ ] Disabling a child with a profile/invocation override succeeds and emits `OVR-004` (Deletion / Stale-Override Test).
