---
sessionId: session-260710-213902-rtgc
---

# Requirements

### Overview & Goals
Introduce **per-step configuration** for `chekr`: each check file can declare its own tunable constants (defaults), which can be overridden globally in `chekr.config.js` and dynamically per CLI run. Alongside this, make step targeting more professional by (a) parsing the check file's top module docstring as the step description, and (b) generalizing every step-targeting command to accept a **step selector** (id, name, or number) instead of an id only.

### Scope
**In Scope**
- **Rule config API**: a check file declares defaults via `export const config = {...}` (or `config = () => ({...})`). Resolved values are delivered to the rule via `context.config` (config-per-step, isolated).
- **Config precedence & merge**: CLI override > `chekr.config.js` `steps[].config` > rule `config` default.
- **Selector-scoped CLI overrides**: `--<selector>.<KEY>=<value>` where `<selector>` explicitly targets one step, so the same constant name (e.g. `WEIGHT`) in step 6 and step 9 is overridden independently.
- **Step selector type** (`id | name | number`): a shared resolver used by `--only`, `--skip`, `--steps`, `--disable`, `--enable`, `prune`, and the new `step` command.
- **Module docstring as description**: the leading `/** ... */` block of a check file becomes its step description (overridable by config).
- **`chekr.config.js` additions**: `StepConfig` gains `config` (constant overrides) and `name`; `description` already exists and is honored.
- **Step details**: `chekr --details <selector>` prints the step's id/name/number/description and its config keys, defaults, descriptions, and override examples.

**Out of Scope**
- No auto-migration / codemod command (explicitly deferred by the user).
- No global magic variable (`__CHEKR__`) injection.
- No change to violation/reporter formats.

### User Stories
- **As a rule author**, I declare default constants once in my check file and document them with a docstring, so consumers can discover and tune them.
- **As a user**, I override a specific step's constant for a single run via `--<selector>.<KEY>=<value>`, targeting exactly step 6 vs step 9.
- **As a user**, I target steps by id, name, or number consistently across all commands.
- **As a user**, I run `chekr --details <selector>` to see that step's description and every configurable constant with its default.

# Technical Design

### Current Implementation
- **Loader** (`packages/cli/src/lib/core/loader.js`): `loadChecks` discovers `check_*.js`, reads the source (already, for the `buildIgnoredLines` warning), imports the module, and derives `fn`/`repoFn`/`checkProject`. `LoadedCheck` already has optional `step`, `description`, `config` fields. `resolveStepOrder` copies `chekr.config.js` `steps[]` onto the checks and applies `only`/`stepOrder`/`disable`/`enable`/`skip` — all matching **by `id`** via a `byId` map.
- **Per-step config** (`packages/cli/src/lib/helpers/config/resolve-step-config.js`): `resolveStepConfig(global, step, cliStepPatch)` merges global defaults, the step object, and a CLI patch into a `resolved` object. The runner (`runner.js` ~line 403) builds `context = { ignoreMarker, options: resolved.options ?? {}, cwd, stepConfig: resolved, report, ... }` and passes it to `fn(source, file, context)` / `repoFn` / `checkProject`.
- **Argv** (`parse-argv.js`): `COMMANDS` whitelist; unknown `--foo=bar` is already captured generically into `flags`. `cliToConfigPatch` maps known flags; `--only`/`--skip`/`--steps` go through `parseArgsString` and are treated as **ids**.
- **Types** (`types/chekr.config.d.ts`): `StepConfig`, `ChekrConfig`, `CliConfigPatch`, `RunContext` (has `options`, `stepConfig`).
- **Execution model**: steps and files run with concurrency/parallelism (`runner.js`), so any shared mutable state between steps is unsafe.

### Key Decisions
**Decision 1 — Rule config API: `export const config` + `context.config` (chosen).**
Evaluated three approaches against reliability, DX, and maintainability:

 Approach | Reliability | DX | Maintainability | Verdict |
---|---|---|---|---|
 **A. `config` export → `context.config`** | High — values passed explicitly per invocation; concurrency-safe; statically analyzable | Good — mirrors the existing `context.options`/`stepConfig` pattern; read `context.config.KEY` | High — typed via `RunContext`, no globals, backward-compatible | **Chosen** |
 B. `config(options)` proxy + rewrite `CONSTANT`→`config.CONSTANT` | Low — module-level `config({...})` runs **once at import**, before the engine knows per-run/per-step overrides, so late overrides can't bind cleanly | Mixed — clean read site but forces rewriting every rule body (breaking) | Medium | Rejected |
 C. Global `__CHEKR__` | Low — a shared mutable global mutated before each step is **race-prone under the existing parallel runner**; hard to test | Convenient (no import) but implicit magic | Low — untyped, global pollution | Rejected |

Approach A wins on all three axes and, critically, is the only one that is safe under the existing concurrent runner and non-breaking for current rules (they keep working; `config` is additive).

**Decision 2 — Overrides are selector-scoped, never global.** Because the same constant name can exist independently in multiple steps (e.g. `WEIGHT` in step 6 and step 9), a CLI override MUST name its step: `--<selector>.<KEY>=<value>`. A bare `--KEY=value` is NOT interpreted as a step-config override. `chekr.config.js` overrides are already scoped (they live inside a `steps[]` entry).

**Decision 3 — Step selector type resolved centrally.** A single `resolveStepSelector(selector, checks)` helper resolves `id | name | number` to a canonical check id; all step-targeting commands and the override parser route through it, so behavior is consistent.

### Proposed Changes
1. **Rule config API (loader).** In `loadChecks`, extract `mod.config` (object or 0-arg function → call it) into `check.config` as the rule-default constants, and `mod.name` into `check.name`. Parse the leading `/** ... */` block of the already-read `sourceCode` (strip `*`/`@tag` lines) into `check.description` (used when config provides none).
2. **Selector resolver (new helper).** `packages/cli/src/lib/helpers/steps/resolve-selector.js` exporting `resolveStepSelector(sel, checks)` and `resolveStepSelectors(list, checks)`. Resolution order: exact id → id without `check_` prefix → `name` (case-insensitive) → step number (`step` field, else 1-based discovery index). Returns canonical id (or `null`).
3. **Generalize step-targeting.** Route `only`/`skip`/`stepOrder`/`disable`/`enable` (in `resolveStepOrder`) and `prune` targeting through the resolver so any selector type works. `--only`/`--skip`/etc. still parse comma lists, but each token is a selector.
4. **CLI override parsing.** In `cliToConfigPatch`, detect flags whose name contains a `.`; split on the **first** dot into `<selector>` and `<key>`, coerce the value (number/boolean/JSON, else string), and accumulate into `patch.stepConfigs[selector][key]`. Selectors are resolved to ids later, once checks are loaded (in the engine/loader), producing `stepConfigsById`.
5. **Merge & deliver.** `resolveStepConfig` gains a `config` result = merge(rule `check.config` defaults, `chekr.config.js` `step.config`, CLI `stepConfigsById[id]`). The runner adds `config: resolved.config ?? {}` to the `context` object. `options` is kept untouched for backward compatibility.
6. **`chekr --details <selector>` command.** Add a details flag handled by `packages/cli/src/commands/step.js`: resolve selector, load the check, print id / name / step number / description, then a professional table-like listing of config keys with defaults (and per-key descriptions when the rule uses `{ default, description }`), plus copy-paste override examples.
7. **Types.** `StepConfig` += `config?: StepOptions`, `name?: NonEmptyString`. `CliConfigPatch` += `stepConfigs?: Record<string, StepOptions>`. `RunContext` += `config: StepOptions`. `LoadedCheck` typedef += `name`, keep `config`, add optional descriptor typing.

### Data Models / Contracts
```js
// Check file authoring (backward compatible; all optional)
export const name = "raw-colors";
export const config = { THRESHOLD: 80, WEIGHT: 3 };
// or descriptor form for richer `chekr step` help:
export const config = () => ({ THRESHOLD: { default: 80, description: "Max allowed" } });

// Rule reads resolved, step-isolated values:
export function checkRawColors(source, file, ctx) {
  const threshold = ctx.config.THRESHOLD; // merged: default < config.js < CLI
}
```
```
CLI:  chekr run --check_raw_colors.THRESHOLD=90 --6.WEIGHT=5
      chekr --only raw_colors,6         # selector by name / number
      chekr --details raw_colors        # dynamic per-step details
chekr.config.js: steps: [{ id: "check_raw_colors", name: "raw-colors",
                            config: { THRESHOLD: 85 }, description: "..." }]
```

### Architecture Diagram
```mermaid
graph TD
    CLI[CLI argv] --> Parser[parseArgv]
    Parser --> Patch[cliToConfigPatch: stepConfigs + selectors]
    Loader[loadChecks: config export + docstring + name] --> Sel[resolveStepSelector]
    Patch --> Sel
    ConfigJs[chekr.config.js steps.config] --> Merge[resolveStepConfig]
    Loader --> Merge
    Sel --> Merge
    Merge --> Runner[runSteps]
    Runner --> Ctx[context.config per step]
    Ctx --> Rule[check fn]
    Sel --> DetailsCmd[chekr details selector]
```

### File Structure
- `packages/cli/src/lib/core/loader.js` — extract `config`/`name`, parse docstring, route ordering through selector resolver.
- `packages/cli/src/lib/helpers/steps/resolve-selector.js` — **new** shared selector resolver.
- `packages/cli/src/argv/parse-argv.js` — add `"step"` to `COMMANDS` (dotted flags already captured).
- `packages/cli/src/argv/cli-to-config-patch.js` — parse `--<selector>.<key>` into `stepConfigs`.
- `packages/cli/src/lib/helpers/config/resolve-step-config.js` — merge rule/config/CLI into `config`.
- `packages/cli/src/lib/core/runner.js` — add `config` to `context`.
- `packages/cli/src/lib/core/engine.js` — resolve `stepConfigs` selectors → ids after load.
- `packages/cli/src/commands/step.js` — **new** per-step help command.
- `packages/cli/src/commands/prune.js` — target via selector resolver.
- `packages/cli/src/index.js` — dispatch `step`, extend help text.
- `types/chekr.config.d.ts` — `StepConfig.config/name`, `CliConfigPatch.stepConfigs`, `RunContext.config`.

### Risks
- **Selector ambiguity** (a name equal to a number, or duplicate names): resolver uses a fixed precedence and returns the first match; `chekr step`/`list` should surface the canonical id to avoid confusion.
- **Value coercion**: `--x.KEY=1` becomes number `1`; document JSON form (`--x.KEY='[1,2]'`) for arrays/objects; keep coercion rules centralized.
- **Backward compatibility**: rules without `config` get `context.config = {}`; existing `context.options` untouched.

### Testing
**Validation Approach** — add Vitest specs mirroring existing `packages/cli` tests; run `bun test` (per repo guidelines use `bun`/`bunx`).
**Key Scenarios** — rule `config` default reaches `context.config`; `chekr.config.js` `steps[].config` overrides default; CLI `--<selector>.KEY` overrides config; same `KEY` in two steps overridden independently; `--only`/`--skip` accept id, name, and number; docstring becomes description; `chekr step <selector>` lists keys/defaults.
**Edge Cases** — unknown selector errors clearly; malformed `--x.=` ignored; descriptor vs plain `config` forms; `config` as function returning defaults.

# Delivery Steps

### ✓ Step 1: Rule config API in loader + type contracts
Check files can declare `config`/`name`, and their top docstring becomes the step description; types reflect the new contracts.

- Update `loadChecks` in `packages/cli/src/lib/core/loader.js` to extract `mod.config` (call it if it's a 0-arg function; keep the descriptor form `{ default, description }` intact) into `check.config`, and `mod.name` into `check.name`.
- Parse the leading `/** ... */` block from the already-read `sourceCode` into `check.description` (strip leading `*`, drop `@tag` lines), used when no config-provided description exists.
- Extend the `LoadedCheck` typedef with `name` and keep/refine `config`.
- Update `types/chekr.config.d.ts`: `StepConfig` += `config?: StepOptions` and `name?: NonEmptyString`; `RunContext` += `config: StepOptions`; `CliConfigPatch` += `stepConfigs?: Record<string, StepOptions>`.

### ✓ Step 2: Shared step-selector resolver and generalized targeting
Every step-targeting path accepts id, name, or number through one resolver.

- Create `packages/cli/src/lib/helpers/steps/resolve-selector.js` with `resolveStepSelector(sel, checks)` and `resolveStepSelectors(list, checks)` (precedence: exact id → id sans `check_` → `name` case-insensitive → step number/discovery index → `null`).
- Route `only`/`stepOrder`/`disable`/`enable`/`skip` in `resolveStepOrder` (`loader.js`) through the resolver so selectors normalize to ids.
- Update `prune` targeting (`packages/cli/src/commands/prune.js`) to resolve its target via the resolver.
- Export the helper from `packages/cli/src/lib/helpers/index.js`.

### ✓ Step 3: Selector-scoped CLI overrides and config merge
Users override a specific step's constant per run, isolated from same-named constants in other steps.

- In `parse-argv.js`, add `"step"` to `COMMANDS` (dotted `--sel.KEY=val` flags are already captured into `flags`).
- In `cli-to-config-patch.js`, detect flags containing `.`, split on the first dot into `<selector>`/`<key>`, coerce the value (number/boolean/JSON/string), and accumulate into `patch.stepConfigs[selector][key]`.
- In `engine.js`, after checks load, resolve `stepConfigs` selectors → canonical ids (`stepConfigsById`) via the resolver.
- In `resolve-step-config.js`, add a merged `config` = rule defaults (`check.config`) < `chekr.config.js` `step.config` < CLI `stepConfigsById[id]`.
- In `runner.js`, add `config: resolved.config ?? {}` to the `context` object passed to `fn`/`repoFn`/`checkProject`.

### ✓ Step 4: `chekr step <selector>` dynamic help command
A new command shows a step's description and all its configurable constants.

- Create `packages/cli/src/commands/step.js`: resolve the selector, load the check, and print id / name / step number / description plus a table of config keys with defaults and per-key descriptions (descriptor form), and copy-paste override examples.
- Wire `step` into dispatch in `packages/cli/src/index.js` and extend the top-level help text to document `chekr step`, the `--<selector>.<KEY>=<value>` syntax, and selector-by-name/number support.

### ✓ Step 5: Tests for config resolution, selectors, and help
Automated specs prove the merge precedence, step isolation, selector types, and help output.

- Add Vitest specs (run with `bun test`) covering: rule default → `context.config`; `chekr.config.js` `config` override; CLI `--<selector>.KEY` override; same `KEY` isolated across two steps; `--only`/`--skip` by id/name/number; docstring → description; `chekr step <selector>` output.
- Include a fixture check exporting `config`, `name`, and a docstring.