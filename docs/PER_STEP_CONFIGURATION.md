# chekr — Per-step configuration and selectors

This guide documents the per-step configuration and step discovery features. It covers rule-defined defaults, workspace and CLI overrides, step selectors, descriptions, and the inspection commands.

## Overview

Each check is an independent step. A check may declare configurable constants, while a project may override those constants for one step without affecting any other step.

Configuration is resolved in this order, from lowest to highest priority:

```text
rule defaults → chekr.config.js steps[].config → CLI override
```

The final values are passed to the check as `context.config`. Configuration is created per step invocation, so a constant with the same name in two steps remains isolated.

## Declare configuration in a check

Use a `config` export containing default values. The check reads the resolved values from the third argument, `context`:

```js
/**
 * Reject values above the configured threshold.
 */
export const name = "max-size";

export const config = {
  THRESHOLD: 80,
  WEIGHT: 3,
};

export function checkMaxSize(source, filePath, context) {
  const threshold = context.config.THRESHOLD;
  const weight = context.config.WEIGHT;

  // Return violations as usual.
  return source.length > threshold
    ? [{ file: filePath, message: `Size exceeds ${threshold}`, weight }]
    : [];
}
```

For configuration that needs to be constructed, export a zero-argument function:

```js
export const config = () => ({
  THRESHOLD: 80,
  ALLOWED_EXTENSIONS: [".js", ".ts"],
});
```

The function is evaluated when the check is loaded. It defines defaults; it does not receive CLI or workspace overrides.

### Document configuration keys

Use descriptor entries when a key needs documentation in `chekr --details`:

```js
export const config = {
  THRESHOLD: {
    default: 80,
    description: "Maximum permitted value before a violation is reported.",
  },
  WEIGHT: {
    default: 3,
    description: "Relative severity used by the reporter.",
  },
};
```

Descriptors are metadata. At runtime, `context.config.THRESHOLD` is `80`, not the descriptor object.

Checks without a `config` export continue to work and receive an empty `context.config` object. Existing `context.options` behavior is unchanged.

## Names and descriptions

Export `name` to give a check a stable, human-readable name:

```js
export const name = "raw-colors";
```

If the check file starts with a JSDoc block, its text becomes the default step description:

```js
/**
 * Prevent raw color literals in application code.
 * Prefer design tokens from the project palette.
 */
export function checkRawColors(source, filePath, context) {
  // ...
}
```

Leading `*` markers are removed and tag lines such as `@example` are omitted. A description explicitly supplied in `chekr.config.js` takes precedence over the module docstring.

## Workspace overrides

Override a step's constants in `chekr.config.js` under its `steps[]` entry:

```js
/** @type {import("chekr").ChekrConfig} */
export default {
  steps: [
    {
      id: "check_raw_colors",
      name: "raw-colors",
      description: "Application source must use palette tokens.",
      config: {
        THRESHOLD: 85,
      },
    },
  ],
};
```

Only the keys supplied in `config` are replaced. Other keys retain their rule defaults. The `name` and `description` fields are also useful when the project wants to override the metadata shown by the CLI.

## CLI overrides

Use a dotted flag whose first component identifies the step and whose second component identifies the constant:

```bash
chekr run --check_raw_colors.THRESHOLD=90
chekr run --raw-colors.THRESHOLD=90
chekr run --6.WEIGHT=5
```

The selector is mandatory. A bare `--THRESHOLD=90` is not a per-step override because it would be ambiguous.

Values are coerced as follows:

| Input | Result |
|-------|--------|
| `90` | number |
| `true` / `false` | boolean |
| valid JSON such as `["a", "b"]` | parsed JSON value |
| any other text | string |

Quote JSON values when your shell would otherwise interpret the brackets or quotes:

```bash
chekr run '--raw-colors.ALLOWED_EXTENSIONS=[".js",".ts"]'
```

CLI values override both workspace values and rule defaults. Overrides are resolved after checks are loaded, so names and numbers work the same way as other step-targeting options.

## Step selectors

A step selector can be:

1. The exact check ID, such as `check_raw_colors`.
2. The bare ID without the `check_` prefix, such as `raw_colors`.
3. The exported/configured name, matched case-insensitively, such as `raw-colors`.
4. The step number, such as `6`.

Resolution uses that order. Exact IDs take precedence over names, and step numbers refer to the configured step number or the one-based discovery position when no number is configured.

Selectors are supported consistently by:

```text
--only
--skip
--steps
--disable
--enable
prune
--details
--<selector>.<KEY>=<value>
```

Examples:

```bash
chekr run --only raw-colors,6
chekr run --skip check_generated_files
chekr run --steps 2,raw-colors
chekr run --disable raw_colors
chekr prune 6
```

## Inspect one step

`--details` displays the selected step's identity, description, configuration keys, effective values, defaults, descriptions, and copy-paste override examples:

```bash
chekr --details raw-colors
chekr --details 6
```

This is useful for discovering a rule's public tuning surface without opening its source file. If a selector cannot be resolved, the command reports an error instead of silently selecting a different step.

## List all steps

Use `chekr step list` for a compact overview:

```bash
chekr step list
```

The table includes the step number, name, an inline description, and a compact configuration summary. Long descriptions and values are truncated with an ellipsis so the list remains readable in a terminal; use `--details` for the complete information for one step.

## TypeScript and editor support

Install `@chekr/types` and annotate the workspace configuration:

```js
/** @type {import("chekr").ChekrConfig} */
export default {
  steps: [
    {
      id: "check_raw_colors",
      config: { THRESHOLD: 85 },
    },
  ],
};
```

The public types include `StepSelector`, `StepConfig.config`, `StepConfig.name`, selector-based filters, selector-scoped `stepConfigs`, and `RunContext.config`.

## Compatibility notes

- Existing checks do not need to be rewritten; `context.config` is additive.
- Do not replace existing rule constants automatically. A rule author must explicitly read values from `context.config` to make them tunable.
- Do not use a global configuration object. Per-step context values are isolated and safe when checks run concurrently.
- There is no migration or codemod command. Adopt the exports incrementally, one check at a time.
