# v3 Architecture Upgrade: Errors & Warnings, Override Integrity, and TypeScript Checkers

## 1. Professional Error & Warning System (`@architecture error`)
Implemented in `src/errors/` and specified in `docs/architecture/error-architecture.md`:
- Model C (Throw / Result / Neither) with segregated 4-part payloads (`code`, `internalMessage`, `externalMessage`, `fixMessage`), explicit `origin` (`"internal"` | `"external"`), secret redaction (`redactSensitive`), `--debug` gate, and 32-code `ERROR_CATALOG`.
- Distinct `ERRORS` and `WARNINGS` sections in `terminal.js` and `errors[]`/`warnings[]` in `agent-json.js` (`schemaVersion: 3`).

## 2. Integrity-Enforced Override System (`@architecture plugin`)
Implemented in `src/core/config/compose-overrides.js` and specified in `docs/architecture/plugin-architecture.md`:
- Single closed seam (`composeLayeredOverrides`) with specificity ladder (`0..6`), loud equal-specificity collision (`OVR-002`), zero-leak parent->child scoping (`scopeParentLayerToChild`), `deepFreeze`, stale-override warnings (`OVR-004`), and secret-leak rejection (`OVR-005`).

## 3. Native TypeScript Checker & Config Support
Implemented in `src/core/checkers/ts-loader.js`, `load-checker.js`, `load-config.js`, and `commands/init.js`:
- Auto-detects `chekr.config.js` / `chekr.config.ts` and loads `.ts`/`.mts` checkers, directory `index.ts` modules, and `.js`->`.ts` relative imports across Bun, Node 22.6+ (`stripTypeScriptTypes`), and Node 18–22.5 (zero-dependency erasable stripper + `.chekr-cache/ts/` mirror).
- `chekr init --ts` scaffolds TypeScript config and example checker.
