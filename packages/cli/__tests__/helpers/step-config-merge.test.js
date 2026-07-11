import { describe, expect, it } from "bun:test";
import { resolveStepConfig } from "../../src/lib/helpers/config/resolve-step-config.js";

describe("resolveStepConfig — per-step constants", () => {
  const ruleConfig = {
    THRESHOLD: { default: 80, description: "Max allowed" },
    WEIGHT: 3,
  };

  it("delivers rule defaults (descriptors collapsed to their default)", () => {
    const resolved = resolveStepConfig({}, { id: "check_x" }, {}, ruleConfig);
    expect(resolved.config).toEqual({ THRESHOLD: 80, WEIGHT: 3 });
  });

  it("lets chekr.config.js step.config override rule defaults", () => {
    const resolved = resolveStepConfig(
      {},
      { id: "check_x", config: { THRESHOLD: 90 } },
      {},
      ruleConfig,
    );
    expect(resolved.config.THRESHOLD).toBe(90);
    expect(resolved.config.WEIGHT).toBe(3);
  });

  it("lets CLI stepConfigsById override config.js and rule defaults", () => {
    const global = { stepConfigsById: { check_x: { THRESHOLD: 99 } } };
    const resolved = resolveStepConfig(
      global,
      { id: "check_x", config: { THRESHOLD: 90 } },
      {},
      ruleConfig,
    );
    expect(resolved.config.THRESHOLD).toBe(99);
  });

  it("isolates same-named constants across steps", () => {
    const global = { stepConfigsById: { check_a: { WEIGHT: 6 }, check_b: { WEIGHT: 9 } } };
    const a = resolveStepConfig(global, { id: "check_a" }, {}, { WEIGHT: 1 });
    const b = resolveStepConfig(global, { id: "check_b" }, {}, { WEIGHT: 1 });
    expect(a.config.WEIGHT).toBe(6);
    expect(b.config.WEIGHT).toBe(9);
  });

  it("defaults to an empty config object when nothing is declared", () => {
    const resolved = resolveStepConfig({}, { id: "check_x" });
    expect(resolved.config).toEqual({});
  });
});
