import { describe, expect, it } from "vitest";
import { defineConfig } from "../../src/contracts/define-config.js";

function validConfig() {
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

describe("defineConfig", () => {
  it("returns the original plain config object", () => {
    const config = validConfig();
    expect(defineConfig(config)).toBe(config);
  });

  it("accepts empty target and checker registries", () => {
    const config = { targets: {}, checkers: {} };
    expect(defineConfig(config)).toBe(config);
  });

  it.each([null, [], new Date(), () => {}])("rejects a non-plain config: %s", (config) => {
    expect(() => defineConfig(config)).toThrow("Config must be a plain object");
  });

  it("requires target and checker registries", () => {
    expect(() => defineConfig({ checkers: {} })).toThrow("Config targets are required");
    expect(() => defineConfig({ targets: {} })).toThrow("Config checkers are required");
  });

  it("rejects unknown fields at every config level", () => {
    const topLevel = validConfig();
    topLevel.extra = true;
    expect(() => defineConfig(topLevel)).toThrow('Unknown field "extra" at config');

    const target = validConfig();
    target.targets.source.extra = true;
    expect(() => defineConfig(target)).toThrow('Unknown field "extra" at targets.source');

    const registration = validConfig();
    registration.checkers.colors.extra = true;
    expect(() => defineConfig(registration)).toThrow('Unknown field "extra" at checkers.colors');

    const profile = validConfig();
    profile.profiles.review.extra = true;
    expect(() => defineConfig(profile)).toThrow('Unknown field "extra" at profiles.review');

    const invocation = validConfig();
    invocation.invocations.review.extra = true;
    expect(() => defineConfig(invocation)).toThrow('Unknown field "extra" at invocations.review');
  });

  it("validates target definitions", () => {
    const mode = validConfig();
    mode.targets.source.mode = "unknown";
    expect(() => defineConfig(mode)).toThrow("targets.source.mode must be one of");

    const include = validConfig();
    include.targets.source.include = [1];
    expect(() => defineConfig(include)).toThrow(
      "targets.source.include must be an array of strings",
    );

    const gitignore = validConfig();
    gitignore.targets.source.gitignore = null;
    expect(() => defineConfig(gitignore)).toThrow(
      "targets.source.gitignore must be a boolean or string",
    );
  });

  it("rejects checker registrations that reference unknown targets", () => {
    const config = validConfig();
    config.checkers.colors.target = "missing";
    expect(() => defineConfig(config)).toThrow(
      'Unknown target "missing" referenced by checkers.colors.target',
    );
  });

  it("validates profile settings and grouping shape", () => {
    const failFast = validConfig();
    failFast.profiles.review.failFast = "false";
    expect(() => defineConfig(failFast)).toThrow("profiles.review.failFast must be a boolean");

    const grouping = validConfig();
    grouping.profiles.review.grouping = { by: "file" };
    expect(() => defineConfig(grouping)).toThrow("profiles.review.grouping.by must be one of");

    const format = validConfig();
    format.profiles.review.format = "json";
    expect(() => defineConfig(format)).toThrow("profiles.review.format must be one of");
  });

  it("rejects unknown profile, checker, and target references", () => {
    const profile = validConfig();
    profile.invocations.review.profile = "missing";
    expect(() => defineConfig(profile)).toThrow('Unknown profile "missing"');

    const checker = validConfig();
    checker.invocations.review.checkers = ["missing"];
    expect(() => defineConfig(checker)).toThrow('Unknown checker "missing"');

    const target = validConfig();
    target.invocations.review.targets = { missing: "full" };
    expect(() => defineConfig(target)).toThrow('Unknown target "missing"');
  });

  it("rejects duplicate invocation checkers", () => {
    const config = validConfig();
    config.invocations.review.checkers = ["colors", "colors"];
    expect(() => defineConfig(config)).toThrow('Duplicate checker "colors"');
  });

  it("validates profile and invocation parameter maps", () => {
    const unknownProfileChecker = validConfig();
    unknownProfileChecker.profiles.review.params = { missing: {} };
    expect(() => defineConfig(unknownProfileChecker)).toThrow('Unknown checker "missing"');

    const unknownInvocationChecker = validConfig();
    unknownInvocationChecker.invocations.review.params = { missing: {} };
    expect(() => defineConfig(unknownInvocationChecker)).toThrow('Unknown checker "missing"');

    const invalidParams = validConfig();
    invalidParams.invocations.review.params.colors = [];
    expect(() => defineConfig(invalidParams)).toThrow(
      "invocations.review.params.colors must be a plain object",
    );
  });
});
