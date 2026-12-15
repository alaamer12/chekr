import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeCli } from "../../../src/cli/execute.ts";
import { CHECKER_TEMPLATE, CONFIG_TEMPLATE } from "../../../src/commands/init.ts";
import { cleanupProjects, contractsUrl, spawnCli, temporaryProject } from "../../support/cli.ts";

afterEach(cleanupProjects);

describe("vNext init command", () => {
  it("scaffolds only the minimal config and example checker", async () => {
    const cwd = await temporaryProject();
    const result = await executeCli(["init"], { cwd });

    expect(result).toEqual({
      exitCode: 0,
      stdout: "Created chekr.config.js\nCreated .chekr/checks/example.js\n",
      stderr: "",
    });
    expect(await readFile(join(cwd, "chekr.config.js"), "utf8")).toBe(CONFIG_TEMPLATE);
    expect(await readFile(join(cwd, ".chekr", "checks", "example.js"), "utf8")).toBe(
      CHECKER_TEMPLATE,
    );
    expect(CONFIG_TEMPLATE).toContain("defineConfig");
    expect(CHECKER_TEMPLATE).toContain("defineChecker");
    await expect(access(join(cwd, ".chekr", "fixes"))).rejects.toThrow();
    expect(spawnCli(["init", "--force"], cwd).status).toBe(0);
  });

  it("refuses to overwrite either file without --force", async () => {
    const cwd = await temporaryProject();
    await executeCli(["init"], { cwd });
    await writeFile(join(cwd, "chekr.config.js"), "// user config\n");
    await writeFile(join(cwd, ".chekr", "checks", "example.js"), "// user checker\n");

    const result = await executeCli(["init"], { cwd });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Scaffold already exists");
    expect(result.stderr).toContain("--force");
    expect(await readFile(join(cwd, "chekr.config.js"), "utf8")).toBe("// user config\n");
    expect(await readFile(join(cwd, ".chekr", "checks", "example.js"), "utf8")).toBe(
      "// user checker\n",
    );
    expect(spawnCli(["init"], cwd).status).toBe(2);
  });

  it("does not create a missing scaffold file when the other file conflicts", async () => {
    const cwd = await temporaryProject();
    await writeFile(join(cwd, "chekr.config.js"), "// existing\n");

    const result = await executeCli(["init"], { cwd });
    expect(result.exitCode).toBe(2);
    await expect(access(join(cwd, ".chekr", "checks", "example.js"))).rejects.toThrow();
  });

  it("overwrites both files only with --force", async () => {
    const cwd = await temporaryProject();
    await executeCli(["init"], { cwd });
    await writeFile(join(cwd, "chekr.config.js"), "// changed\n");
    await writeFile(join(cwd, ".chekr", "checks", "example.js"), "// changed\n");

    const result = await executeCli(["init", "--force"], { cwd });
    expect(result.exitCode).toBe(0);
    expect(await readFile(join(cwd, "chekr.config.js"), "utf8")).toBe(CONFIG_TEMPLATE);
    expect(await readFile(join(cwd, ".chekr", "checks", "example.js"), "utf8")).toBe(
      CHECKER_TEMPLATE,
    );
  });

  it("rejects non-file scaffold paths even with --force", async () => {
    const cwd = await temporaryProject();
    await mkdir(join(cwd, "chekr.config.js"), { recursive: true });

    const result = await executeCli(["init", "--force"], { cwd });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Cannot overwrite non-file scaffold path");
    await expect(access(join(cwd, ".chekr", "checks", "example.js"))).rejects.toThrow();
  });

  it("generates a runnable vNext checker after resolving package imports", async () => {
    const cwd = await temporaryProject();
    await executeCli(["init"], { cwd });
    await mkdir(join(cwd, "src"), { recursive: true });
    await writeFile(join(cwd, "src", "todo.js"), "// TODO: resolve this\n");

    const configPath = join(cwd, "chekr.config.js");
    const checkerPath = join(cwd, ".chekr", "checks", "example.js");
    const config = await readFile(configPath, "utf8");
    const checker = await readFile(checkerPath, "utf8");
    await writeFile(configPath, config.replace('"@chekr/cli"', JSON.stringify(contractsUrl)));
    await writeFile(
      checkerPath,
      checker.replace('"@chekr/cli/contracts"', JSON.stringify(contractsUrl)),
    );

    const result = await executeCli(["run"], { cwd, isTTY: false });
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "failed",
      summary: { checkers: 1, issues: 1, occurrences: 1 },
      issues: [{ checker: "example", rule: "todo" }],
    });
  });
});
