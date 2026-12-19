# Agent Instructions

Preferences for AI agents working in this repository. Follow them on every task, including when delegating to subagents.

---

## Shell & commands

- **Prefer CMD over PowerShell.** PowerShell commands often hang or behave poorly in this environment. Use `cmd /c "..."` for simple one-off commands when needed.
- **Prefer one command at a time.** Do not chain with `&&`, `||`, or pipes unless unavoidable.
- **Complex or multi-step commands:** write a script under [`scratch/`](scratch/), run it, then **delete it when finished**. `scratch/` is gitignored.
- **Package manager:** always use **bun** and **bunx** (not npm, npx, or yarn) unless there is a strong reason not to.

---

## Debugging

- **Try multiple approaches.** If the code looks correct, do not stop at one failed attempt.
- **Escalate systematically:**
  1. Write a **debug SQL file** in `scratch/` and query the database directly to confirm data exists.
  2. If the DB returns expected data, write a **debug script** that calls the existing **service layer** to see if the bug is in the service (hotspot) vs UI/routing.
  3. Keep **hypothesizing and narrowing** until the root cause is found.
- **Scratch debug files:** read configuration via **`process.env`** (never hardcode secrets or connection strings).
- **Clean up:** remove scratch debug files when done.

---

## Repository layout

```text
src/       TypeScript sources (cli/, commands/, contracts/, core/, errors/, model/, reporters/, types/)
tests/     Vitest suite: unit/ (mirrors src/), integration/, support/, fixtures/
scripts/   Repo tooling: bench.mjs (benchmark harness), verify-cli-pack.mjs
docs/      User guides + architecture specs (index: docs/README.md)
dist/      Build output (gitignored)
scratch/   Ephemeral work area (gitignored)
```

There is no `examples/` directory — checker authoring examples live in
[docs/RULE_AUTHORING.md](docs/RULE_AUTHORING.md) and the runnable duplication
fixture project in `tests/fixtures/duplication-example/`.

---

## Gates (enforcement)

Before declaring work done, run `bun run verify` (lint → typecheck → build → test:all) and paste the exit code as evidence. Warnings are failures: `bun run lint` uses `--error-on-warnings`. Full contract: `docs/architecture/gates-architecture.md`. Tests live in `tests/{unit,integration,support,fixtures}/` — see `docs/architecture/testing-architecture.md`.

---

## Git

- Use **Conventional Commits** in imperative mood, in English (e.g. `feat: add user service`, `fix: handle race condition`).
- Add files explicitly when staging — a stray `nul` file in the repo root breaks `git add -A` on Windows.
