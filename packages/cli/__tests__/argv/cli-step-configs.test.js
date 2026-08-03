import { describe, expect, it } from "vitest";
import { cliToConfigPatch, coerceConfigValue } from "../../src/argv/cli-to-config-patch.js";

describe("coerceConfigValue", () => {
  it("coerces numbers, booleans, JSON, and strings", () => {
    expect(coerceConfigValue("90")).toBe(90);
    expect(coerceConfigValue("true")).toBe(true);
    expect(coerceConfigValue("false")).toBe(false);
    expect(coerceConfigValue(true)).toBe(true);
    expect(coerceConfigValue("[1,2,3]")).toEqual([1, 2, 3]);
    expect(coerceConfigValue('{"a":1}')).toEqual({ a: 1 });
    expect(coerceConfigValue("hello")).toBe("hello");
  });
});

describe("cliToConfigPatch — dotted step overrides", () => {
  it("collects --<selector>.<KEY> flags into stepConfigs keyed by selector", () => {
    const { patch } = cliToConfigPatch(
      {
        "check_raw_colors.THRESHOLD": "90",
        "6.WEIGHT": "5",
      },
      [],
    );

    expect(patch.stepConfigs).toEqual({
      check_raw_colors: { THRESHOLD: 90 },
      6: { WEIGHT: 5 },
    });
  });

  it("splits on the first dot so keys may contain dots", () => {
    const { patch } = cliToConfigPatch({ "raw_colors.a.b": "1" }, []);
    expect(patch.stepConfigs).toEqual({ raw_colors: { "a.b": 1 } });
  });

  it("ignores malformed dotted flags", () => {
    const { patch } = cliToConfigPatch({ "raw_colors.": "1", ".KEY": "2" }, []);
    expect(patch.stepConfigs).toBeUndefined();
  });

  it("does not treat known non-dotted flags as step configs", () => {
    const { patch } = cliToConfigPatch({ verbose: true }, []);
    expect(patch.stepConfigs).toBeUndefined();
  });
});

describe("cliToConfigPatch — Code Graph Context flags", () => {
  it("enables CGC for --cgc", () => {
    const { patch } = cliToConfigPatch({ cgc: true }, []);
    expect(patch.experimental).toEqual({ codeGraph: { enabled: true } });
  });

  it("disables CGC for --no-cgc", () => {
    const { patch } = cliToConfigPatch({ "no-cgc": true }, []);
    expect(patch.experimental).toEqual({ codeGraph: { enabled: false } });
  });

  it("lets --no-cgc win when both flags are passed", () => {
    const { patch } = cliToConfigPatch({ cgc: true, "no-cgc": true }, []);
    expect(patch.experimental).toEqual({ codeGraph: { enabled: false } });
  });

  it("leaves experimental untouched when neither flag is passed", () => {
    const { patch } = cliToConfigPatch({ verbose: true }, []);
    expect(patch.experimental).toBeUndefined();
  });
});
