# chekr documentation

## User guides

| Guide | Description |
|-------|-------------|
| [Configuration](CONFIG.md) | `chekr.config.js`, gitignore, per-step overrides, CLI overrides |
| [Per-step configuration](PER_STEP_CONFIGURATION.md) | Rule defaults, selector-scoped overrides, descriptions, and step inspection |
| [Sub-checker families](SUB_CHECKERS.md) | Nested checks, sequential and parallel execution, inheritance, results, and reporting |
| [CLI reference](CLI.md) | Commands, flags, exit codes |
| [Rule authoring](RULE_AUTHORING.md) | Write `check_*.js` rules and `fix_*.js` fixers |
| [Publishing](PUBLISHING.md) | Publish `@chekr/cli` and `@chekr/types` to npm |

## Development

| Guide | Description |
|-------|-------------|
| [Contributing](CONTRIBUTING.md) | Clone, test, lint, verify |
| [Packages](../packages/README.md) | Monorepo layout (2 published packages) |

## Internal (contributors & design)

| Doc | Description |
|-----|-------------|
| [Architecture](internal/ARCHITECTURE.md) | Engine modules and data flow |
| [Requirements](internal/REQUIREMENTS.md) | Feature specification |
| [Decisions](internal/DECISIONS.md) | Design decision log |
| [Roadmap](internal/ROADMAP.md) | Milestones |
| [Future](internal/FUTURE.md) | Long-term vision |

Start here: [../README.md](../README.md)
