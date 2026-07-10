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
- **Dynamic help**: `chekr step <selector>` (and `--help`) prints the step's id/name/number/description and its config keys, defaults, descriptions, and override examples.

**Out of Scope**
- No auto-migration / codemod command (explicitly deferred by the user).
- No global magic variable (`__CHEKR__`) injection.
- No change to violation/reporter formats.

### User Stories
- **As a rule author**, I declare default constants once in my check file and document them with a docstring, so consumers can discover and tune them.
- **As a user**, I override a specific step's constant for a single run via `--<selector>.<KEY>=<value>`, targeting exactly step 6 vs step 9.
- **As a user**, I target steps by id, name, or number consistently across all commands.
- **As a user**, I run `chekr step <selector>` to see that step's description and every configurable constant with its default.


# Technical Design

### Current Implementation
- Rules are loaded from `.js` files in the checks directory.
- `loadChecks` extracts the main check function and repository-level check function.
- `resolveStepOrder` and `resolveStepConfig` handle global and per-step configurations from `chekr.config.js`.

### Proposed Changes
1.  **Rule Definition**:
    - Rules can now export:
      ```js
      export const config = () => ({ threshold: 80 });
      // OR
      export const config = { threshold: 80 };
      ```
2.  **CLI Parsing**:
    - Update `parseArgv` to collect unknown flags into the `flags` record.
    - `cliToConfigPatch` will look for flags containing dots (e.g., `check_raw_colors.threshold`) and group them into a `stepConfigs` object.
3.  **Config Merging**:
    - The new precedence for rule configuration will be:
      1.  **CLI Override** (`--step-id.key=value`)
      2.  **Workspace Config** (`chekr.config.js` -> `steps: [{ id: 'step-id', ...options }]`)
      3.  **Rule Default** (`export const config = ...` in the rule file)
4.  **Step Help Command**:
    - `chekr step <step-id> --help` will:
        - Resolve the step by ID.
        - Load the rule module.
        - Print the rule's `description` (if exported).
        - List the keys and default values from the rule's `config` export.

### Architecture Diagram
```mermaid
graph TD
    CLI[CLI Flags] --> Parser[parseArgv]
    Parser --> Patch[cliToConfigPatch]
    Loader[loadChecks] --> RuleDefaults[Rule config export]
    WorkspaceConfig[chekr.config.js] --> Resolver[resolveStepConfig]
    
    Patch --> Resolver
    RuleDefaults --> Resolver
    WorkspaceConfig --> Resolver
    
    Resolver --> Runner[runSteps]
    Runner --> RuleExecution[Rule fn execution]
```

### File Structure
- `packages/cli/src/argv/parse-argv.js`: Updated to allow dynamic flags.
- `packages/cli/src/argv/cli-to-config-patch.js`: Updated to group step-specific flags.
- `packages/cli/src/lib/core/loader.js`: Updated to extract `config` export.
- `packages/cli/src/lib/helpers/config/resolve-step-config.js`: Updated merging logic.
- `packages/cli/src/commands/step.js`: New command for per-step help.


# Delivery Steps

###   Step 1: Update loader to extract rule-defined configuration defaults
Enhance `LoadedCheck` type and loader logic.

- Update `LoadedCheck` in `packages/cli/src/lib/core/loader.js` to include `ruleConfig` (the rule-defined defaults).
- Update `loadChecks` to import and extract `config` (as a function or object) from the rule module.
- If `config` is a function, call it to get the default values.

###   Step 2: Enhance CLI and config resolution to handle per-step overrides
Allow dynamic flags and map them to step configurations.

- Update `parseArgv` in `packages/cli/src/argv/parse-argv.js` to allow unknown flags without throwing.
- Update `cliToConfigPatch` in `packages/cli/src/argv/cli-to-config-patch.js` to parse flags like `--step-id.key=value` into a `stepConfigs` object.
- Update `resolveStepConfig` in `packages/cli/src/lib/helpers/config/resolve-step-config.js` to merge rule-defined defaults, `chekr.config.js` overrides, and CLI overrides.

###   Step 3: Implement 'chekr step <step-id> --help' command
Add `step` command and its handler.

- Add `"step"` to `COMMANDS` in `packages/cli/src/argv/parse-argv.js`.
- Create `packages/cli/src/commands/step.js` to handle `chekr step <step-id> --help`.
- The handler will load the specified check and print its description and rule-defined configuration keys.
- Wire the new command into `packages/cli/src/index.js`.

###   Step 4: Verify the new per-step configuration feature
Add a smoke test or update existing ones.

- Create a dummy rule that uses a custom configuration.
- Run `chekr run` with CLI overrides and verify the rule receives them.
- Run `chekr step <dummy-id> --help` and verify output.