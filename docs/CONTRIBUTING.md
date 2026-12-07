# Contributing

## Setup & Commands

Use Bun (`bun install`, `bun run lint`, `bun run test:all`, `bun run smoke`, `bun run verify:pack`, `bun run verify`).

## Architecture & Binding Specifications

- [Error architecture](architecture/error-architecture.md)
- [Plugin & override architecture](architecture/plugin-architecture.md)
- [Internal architecture](internal/ARCHITECTURE.md)

Strict dependency direction:

```text
cli/commands -> core, model, reporters, errors
core         -> contracts, model, errors
reporters    -> model
contracts    -> errors (leaf)
model        -> stdlib only
errors       -> stdlib only
```

Never construct raw uncoded errors when a factory in `src/errors/catalog.js` applies. Never bypass `composeLayeredOverrides` for config or parameter merging.
