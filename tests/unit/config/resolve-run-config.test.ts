import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineConfig } from "../../../src/contracts/define-config.ts";
import { resolveRunConfig } from "../../../src/core/config/resolve-run-config.ts";

const contractsUrl = new URL("../../../src/contracts/index.ts", import.meta.url).href;
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project() {
  const cwd = await mkdtemp(join(tmpdir(), "chekr-config-resolve-"));
  temporaryDirectories.push(cwd);
  await writeFile(join(cwd, "package.json"), JSON.stringify({ type: "module" }));
  await mkdir(join(cwd, "checks"));
  return cwd;
}

async function writeChecker(cwd: string, name: string, parameters = "") {
  await writeFile(
    join(cwd, "checks", `${name}.js`),
    `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: ${JSON.stringify(name)},
  description: ${JSON.stringify(`${name} checker`)},
  parameters: { ${parameters} },
  run() { return { issues: [] }; },
});`,
  );
}

function config() {
  return defineConfig({
    targets: {
      source: { mode: "full" },
      docs: { mode: "changed" },
    },
    checkers: {
      first: {
        module: "./checks/first.js",
        target: "source",
        params: { message: "registration", count: 2, options: { layer: "registration" } },
      },
      second: {
        module: "./checks/second.js",
        target: "docs",
        params: { label: "registration" },
      },
    },
    profiles: {
      review: {
        failFast: false,
        grouping: { by: "checker" },
        format: "terminal",
        params: {
          first: {
            message: "profile",
            count: 3,
            enabled: false,
            options: { layer: "profile" },
          },
        },
      },
    },
    invocations: {
      review: {
        profile: "review",
        checkers: ["second", "first"],
        targets: { source: "changed", docs: "staged" },
        params: {
          first: { message: "invocation", count: 4, options: { layer: "invocation" } },
        },
      },
    },
  });
}

async function standardProject() {
  const cwd = await project();
  await writeChecker(
    cwd,
    "first",
    `message: { type: "string", default: "default" },
      count: { type: "number", default: 1 },
      enabled: { type: "boolean", default: true },
      options: { type: "json", default: { layer: "default" } }`,
  );
  await writeChecker(cwd, "second", 'label: { type: "string", default: "second" }');
  return cwd;
}

describe("resolveRunConfig", () => {
  it("resolves parameters through every layer and preserves declaration order", async () => {
    const cwd = await standardProject();
    const resolved = await resolveRunConfig(config(), {
      cwd,
      invocation: "review",
      checkers: ["second", "first"],
      targets: { source: "staged" },
      params: { first: { message: "programmatic", options: { layer: "programmatic" } } },
    });

    expect(resolved.checkers.map((checker) => checker.name)).toEqual(["first", "second"]);
    expect(resolved.checkers[0]).toMatchObject({
      name: "first",
      module: "./checks/first.js",
      target: "source",
      params: {
        message: "programmatic",
        count: 4,
        enabled: false,
        options: { layer: "programmatic" },
      },
    });
    expect(resolved.checkers[1]?.params).toEqual({ label: "registration" });
    expect(resolved.targets).toEqual({ source: "staged", docs: "staged" });
    expect(resolved.params).toEqual({
      first: resolved.checkers[0]?.params,
      second: resolved.checkers[1]?.params,
    });
    expect(resolved.failFast).toBe(false);
    expect(resolved.grouping).toEqual({ by: "checker" });
    expect(resolved.format).toBe("terminal");
    expect(resolved.invocation).toBe("review");
  });

  it("uses execution defaults and target declaration modes without an invocation", async () => {
    const cwd = await standardProject();
    const resolved = await resolveRunConfig(config(), { cwd });

    expect(resolved.checkers.map((checker) => checker.name)).toEqual(["first", "second"]);
    expect(resolved.targets).toEqual({ source: "full", docs: "changed" });
    expect(resolved.failFast).toBe(false);
    expect(resolved.grouping).toBe("auto");
    expect(resolved.format).toBe("agent");
    expect(resolved.invocation).toBeUndefined();
  });

  it("applies programmatic run settings over profile settings", async () => {
    const cwd = await standardProject();
    const resolved = await resolveRunConfig(config(), {
      cwd,
      invocation: "review",
      failFast: true,
      grouping: "none",
      format: "agent",
    });

    expect(resolved.failFast).toBe(true);
    expect(resolved.grouping).toBe("none");
    expect(resolved.format).toBe("agent");
  });

  it("supports an explicit empty checker selection without importing modules", async () => {
    const cwd = await project();
    const resolved = await resolveRunConfig(
      {
        targets: { source: {} },
        checkers: { missing: { module: "./checks/missing.js", target: "source" } },
      },
      { cwd, checkers: [] },
    );

    expect(resolved.checkers).toEqual([]);
    expect(resolved.targets).toEqual({});
    expect(resolved.params).toEqual({});
  });

  it.each([
    [{ invocation: "missing" }, /Unknown invocation "missing"/],
    [{ checkers: ["missing"] }, /Unknown checker "missing"/],
    [{ checkers: ["first", "first"] }, /Duplicate checker "first"/],
    [{ targets: { missing: "full" as const } }, /Unknown target "missing"/],
    [{ params: { missing: {} } }, /Unknown checker "missing"/],
  ])("rejects invalid programmatic references: %j", async (options, message) => {
    const cwd = await standardProject();
    await expect(resolveRunConfig(config(), { cwd, ...options })).rejects.toThrow(message);
  });

  it("does not treat inherited object properties as checker parameter layers", async () => {
    const cwd = await project();
    await writeChecker(cwd, "constructor");
    const resolved = await resolveRunConfig(
      {
        targets: { source: {} },
        checkers: {
          constructor: { module: "./checks/constructor.js", target: "source" },
        },
        profiles: { review: { params: {} } },
        invocations: { review: { profile: "review" } },
      },
      { cwd, invocation: "review" },
    );

    expect(resolved.checkers[0]?.params).toEqual({});
  });

  it("rejects unknown parameters for selected checkers", async () => {
    const cwd = await standardProject();
    await expect(
      resolveRunConfig(config(), { cwd, params: { first: { extra: true } } }),
    ).rejects.toThrow('Invalid parameters for checker "first": Unknown parameter "extra"');
  });

  it("rejects a checker module whose descriptor name differs from its registration", async () => {
    const cwd = await project();
    await writeChecker(cwd, "different");
    await expect(
      resolveRunConfig(
        {
          targets: { source: {} },
          checkers: { first: { module: "./checks/different.js", target: "source" } },
        },
        { cwd },
      ),
    ).rejects.toThrow('Checker registration "first" does not match module name "different".');
  });

  it("surfaces custom parameter validation failures with checker context", async () => {
    const cwd = await project();
    await writeChecker(
      cwd,
      "first",
      `count: {
        type: "number",
        default: 1,
        validate(value) { if (value < 1) throw new Error("count must be positive"); },
      }`,
    );
    await expect(
      resolveRunConfig(
        {
          targets: { source: {} },
          checkers: {
            first: {
              module: "./checks/first.js",
              target: "source",
              params: { count: 0 },
            },
          },
        },
        { cwd },
      ),
    ).rejects.toThrow(
      'Invalid parameters for checker "first": Parameter "count" validation failed: count must be positive',
    );
  });
});
