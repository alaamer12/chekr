import { describe, expect, it } from "vitest";
import { defineConfig } from "../../../src/contracts/define-config.ts";

interface ConfigFixture {
  targets?: unknown;
  checkers?: unknown;
  profiles?: unknown;
  invocations?: unknown;
  [key: string]: unknown;
}

function validConfig(): ConfigFixture {
  return {
    targets: {
      source: {
        root: ".",
        mode: "full",
        include: ["src/**/*.js"],
        exclude: ["dist/**"],
        gitignore: true,
      },
    },
    checkers: {
      colors: { module: "./checks/colors.js", target: "source", params: { level: 2 } },
    },
    profiles: {
      review: {
        failFast: false,
        grouping: { by: "rule" },
        format: "terminal",
        params: { colors: { level: 3 } },
      },
    },
    invocations: {
      review: {
        profile: "review",
        checkers: ["colors"],
        targets: { source: "changed" },
        params: { colors: { level: 4 } },
      },
    },
  };
}

function section(config: ConfigFixture, ...path: string[]): Record<string, unknown> {
  let node = config as Record<string, unknown>;
  for (const key of path) node = node[key] as Record<string, unknown>;
  return node;
}

describe("defineConfig", () => {
  it("returns the original plain config object", () => {
    const config = validConfig();
    expect(defineConfig(config as never)).toBe(config);
  });

  it("accepts empty target and checker registries", () => {
    const config = { targets: {}, checkers: {} };
    expect(defineConfig(config)).toBe(config);
  });

  it.each([null, [], new Date(), () => {}])("rejects a non-plain config: %s", (config) => {
    expect(() => defineConfig(config as never)).toThrow("Config must be a plain object");
  });

  it("requires target and checker registries", () => {
    expect(() => defineConfig({ checkers: {} } as never)).toThrow("Config targets are required");
    expect(() => defineConfig({ targets: {} } as never)).toThrow("Config checkers are required");
  });

  it("rejects unknown fields at every config level", () => {
    const topLevel = validConfig();
    topLevel["extra"] = true;
    expect(() => defineConfig(topLevel as never)).toThrow('Unknown field "extra" at config');

    const target = validConfig();
    section(target, "targets", "source")["extra"] = true;
    expect(() => defineConfig(target as never)).toThrow('Unknown field "extra" at targets.source');

    const registration = validConfig();
    section(registration, "checkers", "colors")["extra"] = true;
    expect(() => defineConfig(registration as never)).toThrow(
      'Unknown field "extra" at checkers.colors',
    );

    const profile = validConfig();
    section(profile, "profiles", "review")["extra"] = true;
    expect(() => defineConfig(profile as never)).toThrow(
      'Unknown field "extra" at profiles.review',
    );

    const invocation = validConfig();
    section(invocation, "invocations", "review")["extra"] = true;
    expect(() => defineConfig(invocation as never)).toThrow(
      'Unknown field "extra" at invocations.review',
    );
  });

  it("validates target definitions", () => {
    const mode = validConfig();
    section(mode, "targets", "source")["mode"] = "unknown";
    expect(() => defineConfig(mode as never)).toThrow("targets.source.mode must be one of");

    const include = validConfig();
    section(include, "targets", "source")["include"] = [1];
    expect(() => defineConfig(include as never)).toThrow(
      "targets.source.include must be an array of strings",
    );

    const gitignore = validConfig();
    section(gitignore, "targets", "source")["gitignore"] = null;
    expect(() => defineConfig(gitignore as never)).toThrow(
      "targets.source.gitignore must be a boolean or string",
    );
  });

  it("rejects checker registrations that reference unknown targets", () => {
    const config = validConfig();
    section(config, "checkers", "colors")["target"] = "missing";
    expect(() => defineConfig(config as never)).toThrow(
      'Unknown target "missing" referenced by checkers.colors.target',
    );
  });

  it("validates profile settings and grouping shape", () => {
    const failFast = validConfig();
    section(failFast, "profiles", "review")["failFast"] = "false";
    expect(() => defineConfig(failFast as never)).toThrow(
      "profiles.review.failFast must be a boolean",
    );

    const grouping = validConfig();
    section(grouping, "profiles", "review")["grouping"] = { by: "file" };
    expect(() => defineConfig(grouping as never)).toThrow(
      "profiles.review.grouping.by must be one of",
    );

    const format = validConfig();
    section(format, "profiles", "review")["format"] = "json";
    expect(() => defineConfig(format as never)).toThrow("profiles.review.format must be one of");
  });

  it("rejects unknown profile, checker, and target references", () => {
    const profile = validConfig();
    section(profile, "invocations", "review")["profile"] = "missing";
    expect(() => defineConfig(profile as never)).toThrow('Unknown profile "missing"');

    const checker = validConfig();
    section(checker, "invocations", "review")["checkers"] = ["missing"];
    expect(() => defineConfig(checker as never)).toThrow('Unknown checker "missing"');

    const target = validConfig();
    section(target, "invocations", "review")["targets"] = { missing: "full" };
    expect(() => defineConfig(target as never)).toThrow('Unknown target "missing"');
  });

  it("rejects duplicate invocation checkers", () => {
    const config = validConfig();
    section(config, "invocations", "review")["checkers"] = ["colors", "colors"];
    expect(() => defineConfig(config as never)).toThrow('Duplicate checker "colors"');
  });

  it("validates profile and invocation parameter maps", () => {
    const unknownProfileChecker = validConfig();
    section(unknownProfileChecker, "profiles", "review")["params"] = { missing: {} };
    expect(() => defineConfig(unknownProfileChecker as never)).toThrow('Unknown checker "missing"');

    const unknownInvocationChecker = validConfig();
    section(unknownInvocationChecker, "invocations", "review")["params"] = { missing: {} };
    expect(() => defineConfig(unknownInvocationChecker as never)).toThrow(
      'Unknown checker "missing"',
    );

    const invalidParams = validConfig();
    section(invalidParams, "invocations", "review", "params")["colors"] = [];
    expect(() => defineConfig(invalidParams as never)).toThrow(
      "invocations.review.params.colors must be a plain object",
    );
  });
});
