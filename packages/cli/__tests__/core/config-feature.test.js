import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { run } from "../../src/lib/core/engine.js";
import { loadChecks } from "../../src/lib/core/loader.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, "../../__fixtures__/config-feature");

describe("loadChecks — rule config API", () => {
  it("extracts name, docstring description, and config defaults", async () => {
    const checks = await loadChecks("./.chekr/checks", FIXTURE);
    const alpha = checks.find((c) => c.id === "check_alpha");

    expect(alpha).toBeDefined();
    expect(alpha.name).toBe("alpha-rule");
    expect(alpha.description).toContain("Alpha rule.");
    // `@tag` lines are stripped from the description.
    expect(alpha.description).not.toContain("@internal");
    // Descriptor form is preserved verbatim on the loaded check.
    expect(alpha.ruleConfig.WEIGHT).toEqual({ default: 1, description: "Alpha weighting factor" });
  });

  it("supports config declared as a 0-arg function", async () => {
    const checks = await loadChecks("./.chekr/checks", FIXTURE);
    const beta = checks.find((c) => c.id === "check_beta");
    expect(beta.ruleConfig).toEqual({ WEIGHT: 2 });
    expect(beta.name).toBe("beta-rule");
  });
});

describe("run() — per-step config delivery", () => {
  const baseRun = (patch = {}) =>
    run({
      cwd: FIXTURE,
      configPath: path.join(FIXTURE, "chekr.config.js"),
      loadFileConfig: false,
      cache: false,
      reporter: "json",
      bail: false,
      ...patch,
    });

  it("delivers rule defaults and chekr.config.js overrides to context.config", async () => {
    const result = await baseRun();
    const messages = result.violations.map((v) => v.message);

    // alpha: chekr.config.js overrides the rule default (1) with 5.
    expect(messages).toContain("alpha:5");
    // beta: no override → rule default (function form) of 2.
    expect(messages).toContain("beta:2");
  });

  it("applies a CLI override targeting a step by name, isolated per step", async () => {
    const result = await baseRun({ stepConfigs: { "beta-rule": { WEIGHT: 9 } } });
    const messages = result.violations.map((v) => v.message);

    // beta overridden by CLI selector-by-name; alpha untouched (still 5).
    expect(messages).toContain("beta:9");
    expect(messages).toContain("alpha:5");
    expect(messages).not.toContain("beta:2");
  });
});
