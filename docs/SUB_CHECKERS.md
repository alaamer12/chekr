# chekr — Sub-checker families

Sub-checker families let one configured step group related checks. A parent step can run its children sequentially or run the complete family together, while the result keeps the parent and child identities.

## Quick example

```js
/** @type {import("chekr").ChekrConfig} */
export default {
  steps: [
    {
      id: "check_architecture",
      extensions: [".js", ".ts"],
      subCheckers: [
        { id: "check_import_boundaries" },
        { id: "check_layer_names", scope: ["src"] },
      ],
    },
  ],
};
```

Children use the same checker IDs and loader conventions as top-level steps. No separate child implementation format is required.

## Execution modes

### Sequential families

Without `parallel_family`, chekr runs the parent first and then children in declaration order:

```js
{
  id: "check_architecture",
  subCheckers: [
    { id: "check_import_boundaries" },
    { id: "check_layer_names" },
  ],
}
```

This mode preserves the normal sequential and bail behavior. If a child fails and bail is enabled, later children may not run. The containing parent result still includes every result that did run.

### Parallel families

Set `parallel_family: true` on the parent to start the parent and all declared children as one family:

```js
{
  id: "check_architecture",
  parallel_family: true,
  subCheckers: [
    { id: "check_import_boundaries" },
    { id: "check_layer_names" },
  ],
}
```

All family members are allowed to settle. A failure does not cancel already-started siblings, and the family aggregates the resulting violations afterward. This is useful when checks are independent and runtime matters more than declaration-order output.

`parallel_family` is specific to the parent family. It does not change the meaning of the existing global `parallel` setting.

## Configuration inheritance

When a child omits a setting, it inherits approved values from the parent’s resolved configuration. A child’s explicit value always wins:

```js
{
  id: "check_architecture",
  include: ["src/**/*"],
  extensions: [".js", ".ts"],
  subCheckers: [
    { id: "check_import_boundaries", extensions: [".ts"] },
    { id: "check_layer_names" },
  ],
}
```

In this example both children inherit `include`, the second child inherits both extensions, and the first child overrides extensions with `.ts`.

The engine maintains an explicit inheritance allowlist so new fields do not propagate accidentally. The current inheritable fields are:

- `include`
- `exclude`
- `gitignore`
- `extensions`
- `scope`
- `ignoreMarker`
- `bail`
- `concurrency`

Fields outside this list are not inherited. In particular, `optimize` and checker-specific `options` must be declared on the child when needed. This prevents a parent’s optimization or implementation-specific settings from silently changing child behavior.

## Results and failure aggregation

The parent result is the containing family result. It fails when the parent or any executed child fails, and its violations include the violations collected from those members. Child result metadata preserves:

```js
{
  id: "check_import_boundaries",
  parentId: "check_architecture",
  depth: 1,
  status: "fail",
  violations: [],
  children: [],
}
```

Each violation retains its originating checker ID, so aggregating violations does not make different checks indistinguishable. Existing flat steps continue to produce their normal top-level result shape; nested metadata is additive.

## Progress and reporters

Interactive progress includes the family and current child context where available. Parallel families use the same progress channel rather than writing independent terminal bars, reducing interleaved output.

The default and compact reporters show child status beneath the parent. JSON and report-file output remains machine-readable and does not receive terminal progress noise; nested results are represented through the parent’s `children` collection and identity fields.

## Validation rules

Configuration validation rejects:

- a non-array `subCheckers` value;
- a child without a valid existing-style checker ID;
- duplicate checker IDs among siblings;
- a non-boolean `parallel_family` value; and
- nesting deeper than the configured engine limit of five levels.

The first release is intended for one visible nested level. The internal result and validation model is recursive so deeper nesting can be enabled without replacing the family model.

An empty `subCheckers` array behaves like no children. A child may also use its own supported step settings, subject to the same validation and loader rules as a top-level step.

## Caching and compatibility

Parent and child executions keep separate checker identities and resolved configurations for cache purposes. A cached child result therefore cannot be confused with the parent or with a same-named child in another family.

Existing configurations without `subCheckers` are unchanged. To adopt families incrementally, add `subCheckers` to one existing step and compare the normal, compact, or JSON report before converting additional steps.

## Recommended usage

- Use sequential families when order or bail behavior is important.
- Use parallel families for independent checks that can safely scan the same inputs concurrently.
- Keep a family focused on one architectural or design-system concern.
- Put child-specific behavior in the child declaration instead of relying on undocumented inheritance.
- Prefer stable, distinct sibling IDs so reports are easy to read.
