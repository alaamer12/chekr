import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeCli } from "../../../src/cli/execute.ts";
import { parseArgv } from "../../../src/cli/parse-argv.ts";
import { createRunOptions, resolveOutputFormat } from "../../../src/cli/run-options.ts";
import { renderRunReport, runExitCode } from "../../../src/commands/run.ts";
import type { RunResult } from "../../../src/types/index.ts";
import {
  checkerSource,
  cleanupProjects,
  contractsUrl,
  spawnCli,
  temporaryProject,
  writeChecker,
  writeConfig,
} from "../../support/cli.ts";

afterEach(cleanupProjects);

async function passingProject() {
  const cwd = await temporaryProject();
  await writeFile(join(cwd, "src", "clean.js"), "export const clean = true;\n");
  await writeChecker(cwd, "alpha", checkerSource("alpha"));
  await writeConfig(cwd, {
    targets: {
      source: { root: ".", include: ["src/**/*.js"], exclude: [], gitignore: false },
    },
    checkers: { alpha: { module: "./.chekr/checks/alpha.js", target: "source" } },
  });
  return cwd;
}

describe("vNext CLI dispatch", () => {
  it("prints help and version without loading project config", async () => {
    const cwd = await temporaryProject();
    await writeFile(join(cwd, "chekr.config.js"), "throw new Error('must not load');\n");

    const help = await executeCli(["--help"], { cwd, isTTY: false });
    expect(help.exitCode).toBe(0);
    expect(help.stderr).toBe("");
    expect(help.stdout).toContain("Usage:");
    expect(help.stdout).toContain("run");
    expect(help.stdout).toContain("list");
    expect(help.stdout).toContain("validate");
    expect(help.stdout).toContain("init");

    const commandHelp = await executeCli(["run", "--help"], { cwd, isTTY: false });
    expect(commandHelp.exitCode).toBe(0);
    expect(commandHelp.stdout).toContain("--param <checker.name=value>");
    expect(commandHelp.stdout).toContain("--path <directory>");

    const version = await executeCli(["--version"], { cwd, isTTY: false });
    expect(version.exitCode).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(version.stderr).toBe("");
  });

  it("spawns the executable for help, version, and usage errors", () => {
    const help = spawnCli(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Usage:");
    expect(help.stderr).toBe("");

    const version = spawnCli(["--version"]);
    expect(version.status).toBe(0);
    expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    expect(version.stderr).toBe("");

    const invalid = spawnCli(["run", "--unknown"]);
    expect(invalid.status).toBe(2);
    expect(invalid.stdout).toBe("");
    expect(invalid.stderr).toContain("Unknown option for run");
  });

  it("maps usage errors to exit code 2 with empty stdout", async () => {
    const result = await executeCli(["run", "--not-an-option"], { cwd: process.cwd() });
    expect(result).toEqual({
      exitCode: 2,
      stdout: "",
      stderr:
        "chekr [CLI-001] (external): Unknown option for run: --not-an-option\n" +
        "  Fix: Run `chekr --help` to see valid commands and options.\n",
    });
  });

  it("emits one compact agent JSON line and exits 0 for a passing run", async () => {
    const cwd = await passingProject();
    const result = await executeCli(["run"], { cwd, isTTY: false });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      schemaVersion: 3,
      status: "passed",
      passed: true,
      summary: { checkers: 1, issues: 0, errors: 0 },
    });

    const spawned = spawnCli(["run"], cwd);
    expect(spawned.status).toBe(0);
    expect(spawned.stderr).toBe("");
    expect(JSON.parse(spawned.stdout).status).toBe("passed");
  });

  it("exits 1 for findings", async () => {
    const cwd = await temporaryProject();
    await writeFile(join(cwd, "src", "finding.js"), "export const value = 1;\n");
    await writeChecker(
      cwd,
      "alpha",
      checkerSource(
        "alpha",
        `return { issues: [{ rule: "finding", message: "Found it", severity: "error", occurrences: [{ file: files[0].path, line: 1 }] }] };`,
        "{ files }",
      ),
    );
    await writeConfig(cwd, {
      targets: { source: { include: ["src/**/*.js"] } },
      checkers: { alpha: { module: "./.chekr/checks/alpha.js", target: "source" } },
    });

    const result = await executeCli(["run"], { cwd, isTTY: false });
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "failed", summary: { issues: 1 } });
    expect(spawnCli(["run"], cwd).status).toBe(1);
  });

  it("exits 1 and reports isolated checker errors in the canonical result", async () => {
    const cwd = await temporaryProject();
    await writeChecker(cwd, "broken", checkerSource("broken", 'throw new Error("boom");'));
    await writeConfig(cwd, {
      targets: { source: { include: ["src/**/*.js"] } },
      checkers: { broken: { module: "./.chekr/checks/broken.js", target: "source" } },
    });

    const result = await executeCli(["run"], { cwd, isTTY: false });
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "failed",
      summary: { errors: 1 },
      errors: [{ checker: "broken", message: 'Checker "broken" threw an unhandled error: boom' }],
    });
    expect(spawnCli(["run"], cwd).status).toBe(1);
  });

  it.each([
    [["run", "--config", "missing.js"], /Failed to load config/],
    [["run", "missing-invocation"], /Unknown invocation/],
    [["run", "--path", "missing-directory"], /Invalid --path/],
  ])("maps config and target failures to exit code 2: %j", async (args, message) => {
    const cwd = await passingProject();
    const result = await executeCli(args, { cwd, isTTY: false });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(message);
    expect(spawnCli(args, cwd).status).toBe(2);
  });

  it("maps checker module-load failures to exit code 2", async () => {
    const cwd = await temporaryProject();
    await writeConfig(cwd, {
      targets: { source: {} },
      checkers: { missing: { module: "./.chekr/checks/missing.js", target: "source" } },
    });

    const result = await executeCli(["run"], { cwd, isTTY: false });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("missing.js");
  });

  it("uses --path as the project working directory", async () => {
    const cwd = await passingProject();
    const result = await executeCli(["run", "--path", cwd], {
      cwd: process.cwd(),
      isTTY: false,
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).status).toBe("passed");
  });

  it("maps cancellation to exit code 130", async () => {
    const cwd = await passingProject();
    const controller = new AbortController();
    controller.abort();

    const result = await executeCli(["run"], { cwd, signal: controller.signal, isTTY: false });
    expect(result).toEqual({
      exitCode: 130,
      stdout: "",
      stderr: "chekr [CLI-005] (external): Cancelled\n",
    });
  });
});

describe("vNext run options and output", () => {
  it("defaults to terminal for TTY and agent for non-TTY", () => {
    const config = { profiles: {}, invocations: {} } as never;
    expect(resolveOutputFormat(config, undefined, undefined, true)).toBe("terminal");
    expect(resolveOutputFormat(config, undefined, undefined, false)).toBe("agent");
  });

  const emptyResult = {
    schemaVersion: 3,
    status: "passed",
    passed: true,
    summary: {
      checkers: 0,
      issues: 0,
      occurrences: 0,
      affectedFiles: 0,
      errors: 0,
      warnings: 0,
      suppressedIssues: 0,
      suppressedOccurrences: 0,
    },
    tree: [],
    checkers: [],
    issues: [],
    groups: [],
    errors: [],
    warnings: [],
    diagnostics: [],
  } as unknown as RunResult;

  it("maps canonical run outcomes to the specified exit codes", () => {
    expect(runExitCode(emptyResult)).toBe(0);
    expect(runExitCode({ ...emptyResult, status: "failed", passed: false })).toBe(1);
    expect(runExitCode({ ...emptyResult, status: "cancelled", passed: false })).toBe(130);
  });

  it("renders compact agent JSON and TTY-aware terminal output purely", () => {
    const agent = renderRunReport(emptyResult, { format: "agent", isTTY: true });
    expect(agent.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(agent)).toEqual(emptyResult);

    const terminal = renderRunReport(emptyResult, { format: "terminal", isTTY: false });
    expect(terminal).toContain("PASSED");
    expect(terminal).not.toContain("\u001B[");

    const colored = renderRunReport(emptyResult, { format: "terminal", isTTY: true });
    expect(colored).toContain("\u001B[");
  });

  it("formats opt-in progress separately from run output", async () => {
    const cwd = await temporaryProject();
    const { options, bufferedStderr } = await createRunOptions(parseArgv(["run", "--progress"]), {
      cwd,
      isTTY: false,
      isStderrTTY: false,
    });
    options.onProgress?.("alpha", {
      phase: "scan\ninjected",
      completed: 1,
      total: 2,
    } as never);
    expect(bufferedStderr).toEqual(["[alpha] scan injected 1/2\n"]);
  });

  it("coerces repeated typed parameters and honors invocation profile formatting", async () => {
    const cwd = await temporaryProject();
    await writeFile(join(cwd, "src", "value.js"), "export const value = 1;\n");
    await writeChecker(
      cwd,
      "alpha",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "alpha",
  description: "Typed parameters",
  parameters: {
    count: { type: "number", default: 1 },
    enabled: { type: "boolean", default: true },
    options: { type: "json", default: {} },
  },
  run({ files, params }) {
    return { issues: [{
      rule: "typed",
      message: JSON.stringify(params),
      severity: "error",
      occurrences: [{ file: files[0].path, line: 1 }],
    }] };
  },
});`,
    );
    await writeConfig(cwd, {
      targets: { source: { include: ["src/**/*.js"] } },
      checkers: { alpha: { module: "./.chekr/checks/alpha.js", target: "source" } },
      profiles: { review: { format: "terminal", grouping: "none" } },
      invocations: { review: { profile: "review", checkers: ["alpha"] } },
    });

    const terminal = await executeCli(["run", "review"], { cwd, isTTY: true });
    expect(terminal.exitCode).toBe(1);
    expect(terminal.stdout).toContain("FAILED");
    expect(terminal.stdout).toContain("\u001B[");

    const plainTerminal = await executeCli(["run", "review"], { cwd, isTTY: false });
    expect(plainTerminal.stdout).not.toContain("\u001B[");

    const agent = await executeCli(
      [
        "run",
        "review",
        "--format",
        "agent",
        "--param",
        "alpha.count=2",
        "--param",
        "alpha.enabled=false",
        '--param=alpha.options={"mode":"strict"}',
      ],
      { cwd, isTTY: false },
    );
    const issue = JSON.parse(agent.stdout).issues[0];
    expect(JSON.parse(issue.message)).toEqual({
      count: 2,
      enabled: false,
      options: { mode: "strict" },
    });
  });

  it("rejects invalid typed parameter values before running", async () => {
    const cwd = await temporaryProject();
    await writeChecker(
      cwd,
      "alpha",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "alpha",
  description: "Number parameter",
  parameters: { count: { type: "number" } },
  run() { return { issues: [] }; },
});`,
    );
    await writeConfig(cwd, {
      targets: { source: {} },
      checkers: { alpha: { module: "./.chekr/checks/alpha.js", target: "source" } },
    });

    const result = await executeCli(["run", "--param", "alpha.count=nope"], { cwd });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Invalid value for --param alpha.count");
  });

  it("maps path, typed params, fail-fast, grouping, and format overrides", async () => {
    const cwd = await temporaryProject();
    await writeChecker(
      cwd,
      "alpha",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "alpha",
  description: "Overrides",
  parameters: {
    count: { type: "number" },
    enabled: { type: "boolean" },
    options: { type: "json" },
  },
  run() { return { issues: [] }; },
});`,
    );
    await writeConfig(cwd, {
      targets: { source: {} },
      checkers: { alpha: { module: "./.chekr/checks/alpha.js", target: "source" } },
    });

    const { options } = await createRunOptions(
      parseArgv([
        "run",
        "--path",
        cwd,
        "--param",
        "alpha.count=3",
        "--param",
        "alpha.enabled=false",
        '--param=alpha.options={"key":true}',
        "--fail-fast",
        "--group-by",
        "checker",
        "--format",
        "terminal",
      ]),
      { cwd: process.cwd(), isTTY: false, isStderrTTY: false },
    );

    expect(options).toMatchObject({
      cwd,
      params: { alpha: { count: 3, enabled: false, options: { key: true } } },
      failFast: true,
      grouping: { by: "checker" },
      format: "terminal",
    });
  });

  it.each([
    [["run", "--format", "json"], /Invalid value for --format/],
    [["run", "--group-by", "file"], /Invalid value for --group-by/],
  ])("rejects invalid presentation options before loading config: %j", async (args, message) => {
    const cwd = await temporaryProject();
    await writeFile(join(cwd, "chekr.config.js"), "throw new Error('must not load');\n");
    const result = await executeCli(args, { cwd });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toMatch(message);
    expect(result.stderr).not.toContain("must not load");
  });

  it("applies changed/staged modes only to invocation-selected targets", async () => {
    const cwd = await temporaryProject();
    await writeConfig(cwd, {
      targets: { source: {}, docs: {}, extra: {} },
      checkers: {
        alpha: { module: "./.chekr/checks/alpha.js", target: "source" },
        docs: { module: "./.chekr/checks/docs.js", target: "docs" },
      },
      invocations: {
        review: { checkers: ["alpha"], targets: { extra: "full" } },
      },
    });

    const changed = await createRunOptions(parseArgv(["run", "review", "--changed"]), {
      cwd,
      isTTY: false,
      isStderrTTY: false,
    });
    expect(changed.options.targets).toEqual({ source: "changed", extra: "changed" });

    const staged = await createRunOptions(parseArgv(["run", "--staged"]), {
      cwd,
      isTTY: false,
      isStderrTTY: false,
    });
    expect(staged.options.targets).toEqual({ source: "staged", docs: "staged" });
  });

  it("keeps progress on stderr and agent stdout pure", async () => {
    const cwd = await temporaryProject();
    await writeChecker(
      cwd,
      "alpha",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "alpha",
  description: "Progress",
  run({ progress }) {
    progress({ phase: "scan", completed: 1, total: 1 });
    return { issues: [] };
  },
});`,
    );
    await writeConfig(cwd, {
      targets: { source: {} },
      checkers: { alpha: { module: "./.chekr/checks/alpha.js", target: "source" } },
    });

    const quiet = await executeCli(["run"], { cwd, isTTY: false });
    expect(quiet.stderr).toBe("");
    expect(JSON.parse(quiet.stdout).status).toBe("passed");

    const progress = await executeCli(["run", "--progress", "--no-cache"], {
      cwd,
      isTTY: false,
    });
    expect(progress.stderr).toContain("[targets] resolve 1/1");
    expect(progress.stderr).toContain("[alpha] scan 1/1");
    expect(JSON.parse(progress.stdout).status).toBe("passed");
    expect(progress.stdout).not.toContain("resolve 1/1");
    expect(progress.stdout).not.toContain("scan 1/1");
  });
});

describe("vNext list and validate commands", () => {
  async function inspectionProject() {
    const cwd = await temporaryProject();
    await writeChecker(cwd, "zeta", checkerSource("zeta"));
    await writeChecker(
      cwd,
      "alpha",
      `import { writeFileSync } from "node:fs";
import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "alpha",
  description: "Alpha checker",
  parameters: {
    count: { type: "number", default: 2, description: "Maximum count" },
    enabled: { type: "boolean", default: true },
  },
  run() {
    writeFileSync("ran.marker", "yes");
    return { issues: [] };
  },
});`,
    );
    await writeConfig(cwd, {
      targets: { source: { mode: "changed", include: ["src/**/*.js"] } },
      checkers: {
        zeta: { module: "./.chekr/checks/zeta.js", target: "source" },
        alpha: { module: "./.chekr/checks/alpha.js", target: "source" },
      },
    });
    return cwd;
  }

  it("lists descriptors in declaration order without resolving targets or running checks", async () => {
    const cwd = await inspectionProject();
    const result = await executeCli(["list"], { cwd, isTTY: false });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.indexOf("● zeta")).toBeLessThan(result.stdout.indexOf("● alpha"));
    expect(result.stdout).toContain("count (number) — Maximum count; default: 2");
    expect(result.stdout).toContain("enabled (boolean); default: true");
    expect(result.stdout).toContain("parameters: none");
    await expect(access(join(cwd, "ran.marker"))).rejects.toThrow();
  });

  it("validates descriptors without running checks or resolving Git targets", async () => {
    const cwd = await inspectionProject();
    const result = await executeCli(["validate"], { cwd, isTTY: false });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Configuration valid: 2 root checker(s)");
    expect(result.stderr).toBe("");
    await expect(access(join(cwd, "ran.marker"))).rejects.toThrow();
  });

  it("reports all checker descriptor failures as structured stderr", async () => {
    const cwd = await temporaryProject();
    await writeChecker(
      cwd,
      "broken",
      "export default { name: 'broken', description: 'Broken' };\n",
    );
    await writeConfig(cwd, {
      targets: { source: {} },
      checkers: {
        broken: { module: "./.chekr/checks/broken.js", target: "source" },
        missing: { module: "./.chekr/checks/missing.js", target: "source" },
      },
    });

    const result = await executeCli(["validate"], { cwd, isTTY: false });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    const report = JSON.parse(result.stderr);
    expect(report.valid).toBe(false);
    expect(report.errors.map((error: { checker: string }) => error.checker)).toEqual([
      "broken",
      "missing",
    ]);
    expect(report.errors[0]).toMatchObject({ code: "LDR-001", checker: "broken" });
    expect(spawnCli(["validate"], cwd).status).toBe(2);
  });

  it("validates configured parameter values without running checks", async () => {
    const cwd = await temporaryProject();
    await writeChecker(
      cwd,
      "alpha",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "alpha",
  description: "Configured parameters",
  parameters: { count: { type: "number" } },
  run() { throw new Error("must not run"); },
});`,
    );
    await writeConfig(cwd, {
      targets: { source: { mode: "changed" } },
      checkers: {
        alpha: {
          module: "./.chekr/checks/alpha.js",
          target: "source",
          params: { count: "not-a-number" },
        },
      },
    });

    const result = await executeCli(["validate"], { cwd, isTTY: false });
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stderr)).toMatchObject({
      valid: false,
      errors: [{ code: "CTR-002", message: expect.stringContaining("Invalid parameters") }],
    });
  });

  it("reports config validation failures in the same structured format", async () => {
    const cwd = await temporaryProject();
    await writeFile(join(cwd, "chekr.config.js"), "export default { checkers: {} };\n");

    const result = await executeCli(["validate"], { cwd, isTTY: false });
    expect(result.exitCode).toBe(2);
    expect(JSON.parse(result.stderr)).toMatchObject({
      valid: false,
      errors: [{ code: "CFG-001", message: expect.stringContaining("targets are required") }],
    });
  });

  it("treats an empty config as a successful list and validation no-op", async () => {
    const cwd = await temporaryProject();
    expect((await executeCli(["list"], { cwd })).stdout).toBe("No checkers registered.\n");
    expect((await executeCli(["validate"], { cwd })).stdout).toContain(
      "Configuration valid: 0 root checker(s)",
    );
  });
});
