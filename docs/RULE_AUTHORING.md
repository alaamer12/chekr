# Checker Authoring (JavaScript & TypeScript)

A CHEKR checker is an ESM JavaScript (`.js`, `.mjs`) or TypeScript (`.ts`, `.mts`) module that default-exports `defineChecker(...)`.

## TypeScript Checkers (`.ts`)

- **On Bun:** `.ts` / `.mts` files execute natively.
- **On Node.js:** Uses Node's built-in `module.stripTypeScriptTypes` (requires Node 22.13+; CHEKR's `engines` floor is Node 22.18) and caches compiled ESM mirrors under `.chekr-cache/ts/<hash>/` so multi-file `.ts` graphs work across `worker_threads` and `child_process`.
- **Fallback:** If `module.stripTypeScriptTypes` is unavailable, CHEKR falls back to a zero-dependency erasable-TypeScript stripper (`interface`, `type`, `import type`, annotations, `as const` objects); non-erasable constructs (`enum`, `namespace`, parameter properties) fail cleanly with `TSL-002`. This path is unreachable on supported Node versions.

```ts
/**
 * Prevents leftover debugger statements from reaching production builds.
 */
import { defineChecker } from "@chekr/cli/contracts";

export default defineChecker({
  name: "no-debugger",
  description: "Reject debugger statements",
  run({ files, signal }) {
    const issues = [];
    for (const file of files) {
      if (file.status !== "present" || file.text === null) continue;
      signal.throwIfAborted();
      file.text.split("\n").forEach((line: string, index: number) => {
        if (!/\bdebugger\s*;/.test(line)) return;
        issues.push({
          issueId: "debugger-statement",
          rule: "no-debugger",
          message: "Remove the debugger statement",
          severity: "error",
          fixStrategy: "remove-debugger",
          occurrences: [{ file: file.path, line: index + 1 }],
        });
      });
    }
    return { issues };
  },
});
```

## Module Docstrings & Parent/Child Families

- Leading `/** ... */` JSDoc comments in `.js` and `.ts` checkers are extracted automatically into `doc` (overridable via `defineChecker({ doc })`).
- `children` + `familyType`:
  - `"group"` (default): children (`parent/child`) execute **in parallel** across the pool.
  - `"relationship"`: parent `prepare()` runs once, passes `prepared` sequentially to each child in one worker, and runs parent `dispose()` in `finally`.

## Immutability, Cache & Inline Suppression

- `params` is deeply frozen; mutating it inside a checker throws in strict mode.
- `cache.get`/`cache.set` failures emit non-fatal `CAC-001` warnings without failing the checker.
- `@chekr-ignore` parses C-style comments (`//` and `/* */`), matches `all`, exact `parent/child`, `parent`, or `issueId`, and emits `SUP-101..105` external warnings for malformed directives.
