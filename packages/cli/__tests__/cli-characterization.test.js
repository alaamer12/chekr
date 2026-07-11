import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const entrypoint = path.resolve(testDir, "../src/index.js");

function runCli(...args) {
  return spawnSync(process.execPath, [entrypoint, ...args], {
    cwd: path.resolve(testDir, "../.."),
    encoding: "utf8",
  });
}

describe("CLI characterization", () => {
  it("prints global help without running checks", () => {
    const result = runCli("--help");

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage:");
    expect(result.stdout).toContain("step list");
    expect(result.stdout).toContain("--no-cache");
    expect(result.stderr).toBe("");
  });

  it("prints the package version", () => {
    const result = runCli("--version");

    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("treats an unrecognized first positional as the default run input", () => {
    const result = runCli("not-a-command");

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain("Unknown command");
  });

  it("rejects an unknown short flag", () => {
    const result = runCli("run", "-x");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Unknown short flag: -x");
  });

  it("rejects a missing option value", () => {
    const result = runCli("run", "--config");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Missing value for --config");
  });

  it("dispatches step list as a nested command", () => {
    const result = runCli("step", "list", "--config", "missing-config.js");

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain("Unknown command");
    expect(result.stderr + result.stdout).not.toContain("Unknown command");
  });

  it("keeps details as a selector-oriented entrypoint option", () => {
    const result = runCli("--details");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Missing value for --details");
  });
});
