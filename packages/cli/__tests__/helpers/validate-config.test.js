import { describe, expect, it } from "vitest";
import { ConfigError, validateConfig } from "../../src/lib/helpers/config/validate-config.js";

describe("validateConfig", () => {
  it("accepts a valid config", () => {
    const config = validateConfig({
      checksDir: "./.chekr/checks",
      reporter: "json",
      concurrency: 4,
      steps: [{ id: "check_raw_colors", enabled: true }],
    });

    expect(config.checksDir).toBe("./.chekr/checks");
  });

  it("throws ConfigError with field path for invalid reporter", () => {
    try {
      validateConfig({ reporter: "verbose" });
      expect.fail("expected ConfigError");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.path).toBe("reporter");
    }
  });

  it("validates step ids", () => {
    try {
      validateConfig({ steps: [{ id: "" }] });
      expect.fail("expected ConfigError");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.path).toBe("steps[0].id");
    }
  });

  it("rejects step id without check_ prefix", () => {
    try {
      validateConfig({ steps: [{ id: "raw_colors" }] });
      expect.fail("expected ConfigError");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.path).toBe("steps[0].id");
    }
  });

  it("rejects invalid check id format", () => {
    try {
      validateConfig({ steps: [{ id: "check_RawColors" }] });
      expect.fail("expected ConfigError");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.path).toBe("steps[0].id");
    }
  });

  it("rejects invalid scanMode", () => {
    try {
      validateConfig({ scanMode: "partial" });
      expect.fail("expected ConfigError");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.path).toBe("scanMode");
    }
  });

  it("rejects non-object config", () => {
    expect(() => validateConfig(null)).toThrow(ConfigError);
  });

  it("validates nested checkers and family settings", () => {
    expect(
      validateConfig({
        steps: [
          { id: "check_parent", parallel_family: true, subCheckers: [{ id: "check_child" }] },
        ],
      }),
    ).toBeTruthy();
  });

  it("rejects duplicate sibling nested checkers with a path", () => {
    try {
      validateConfig({
        steps: [
          { id: "check_parent", subCheckers: [{ id: "check_child" }, { id: "check_child" }] },
        ],
      });
      expect.fail("expected ConfigError");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(error.path).toBe("steps[0].subCheckers[1].id");
    }
  });
});
