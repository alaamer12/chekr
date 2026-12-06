import { describe, expect, it } from "vitest";
import { parseArgv } from "../../src/cli/parse-argv.js";

describe("vNext CLI argument parsing", () => {
  it("defaults to run and accepts an optional invocation", () => {
    expect(parseArgv([])).toMatchObject({
      command: "run",
      commandExplicit: false,
      invocation: undefined,
      help: false,
      version: false,
    });
    expect(parseArgv(["review"])).toMatchObject({ command: "run", invocation: "review" });
    expect(parseArgv(["run", "review"])).toMatchObject({
      command: "run",
      commandExplicit: true,
      invocation: "review",
    });
  });

  it("parses every run option and repeated parameters", () => {
    const parsed = parseArgv([
      "run",
      "review",
      "--config",
      "custom.js",
      "--param",
      "alpha.count=2",
      "--param=alpha.enabled=false",
      "--path",
      "packages/app",
      "--changed",
      "--fail-fast",
      "--group-by",
      "rule",
      "--format=terminal",
      "--progress",
    ]);

    expect(parsed.flags).toEqual({
      config: "custom.js",
      param: ["alpha.count=2", "alpha.enabled=false"],
      path: "packages/app",
      changed: true,
      "fail-fast": true,
      "group-by": "rule",
      format: "terminal",
      progress: true,
    });
    expect(parsed.invocation).toBe("review");
  });

  it("parses command-specific options and global help/version", () => {
    expect(parseArgv(["list", "--config=config.js"])).toMatchObject({
      command: "list",
      flags: { config: "config.js" },
    });
    expect(parseArgv(["validate", "-h"])).toMatchObject({ command: "validate", help: true });
    expect(parseArgv(["init", "--force", "-v"])).toMatchObject({
      command: "init",
      flags: { force: true, version: true },
      version: true,
    });
  });

  it("supports the option terminator", () => {
    expect(parseArgv(["run", "--", "--literal-invocation"])).toMatchObject({
      invocation: "--literal-invocation",
      flags: {},
    });
  });

  it.each([
    [["run", "--unknown"], /Unknown option for run/],
    [["list", "--format", "agent"], /Unknown option for list/],
    [["run", "--config"], /Missing value for --config/],
    [["run", "--path="], /Missing value for --path/],
    [["run", "--changed", "--staged"], /cannot be used together/],
    [["run", "--progress=true"], /does not take a value/],
    [["run", "--config=a", "--config=b"], /Duplicate option: --config/],
    [["run", "one", "two"], /Unexpected argument: two/],
    [["list", "extra"], /Unexpected argument: extra/],
    [["run", "-x"], /Unknown short flag/],
  ])("rejects invalid argv %j", (argv, message) => {
    expect(() => parseArgv(argv)).toThrow(message);
  });
});
