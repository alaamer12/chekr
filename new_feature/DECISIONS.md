# Architectural Decision Records (vNext+ / v3)

- **DD-17:** Leading JSDoc module docstring extraction (`src/core/checkers/docstring.js`).
- **DD-18:** Explicit `familyType` (`"group"` parallel vs `"relationship"` sequential shared-`prepare`).
- **DD-19:** Zero-config hybrid pool (`concurrency: "auto"`, `isolation: "worker"`) with `process` and `inline` overrides.
- **DD-20:** Worker-local target snapshot caching by `(targetName, targetFingerprint)`.
- **DD-21:** Real-time `stderr` live progress tree with transient ANSI rewrites + Biome-style code frames.
- **DD-22:** Zero-dependency stdlib core for instant startup and clean optional swap points.
- **DD-23:** Model C Three-Contract error & warning architecture (`src/errors/`).
- **DD-24:** Single closed override composition seam (`src/core/config/compose-overrides.js`).
- **DD-25:** Multi-runtime TypeScript checker & config support (`src/core/checkers/ts-loader.js`).
- **DD-26:** Canonical result `schemaVersion: 3`.
