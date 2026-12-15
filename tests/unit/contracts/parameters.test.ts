import { describe, expect, it, vi } from "vitest";
import { coerceParameterValue, resolveCheckerParams } from "../../../src/contracts/parameters.ts";
import type { ParameterDefinitionMap } from "../../../src/types/index.ts";

const RAW_DEFINITIONS = {
  message: { type: "string", default: "default" },
  count: { type: "number", default: 1 },
  enabled: { type: "boolean", default: true },
  options: { type: "json", default: { nested: [1, { active: true }] } },
  optional: { type: "string" },
};

function definitions(): ParameterDefinitionMap {
  return RAW_DEFINITIONS as unknown as ParameterDefinitionMap;
}

describe("resolveCheckerParams", () => {
  it("applies defaults followed by override layers", () => {
    const params = resolveCheckerParams(
      definitions(),
      { message: "registration", count: 2 },
      { message: "profile", enabled: false },
      { message: "invocation" },
      { message: "programmatic", count: 5 },
    );

    expect(params).toEqual({
      message: "programmatic",
      count: 5,
      enabled: false,
      options: { nested: [1, { active: true }] },
    });
    expect(params).not.toHaveProperty("optional");
  });

  it("ignores undefined layers but rejects other malformed layers", () => {
    expect(resolveCheckerParams(definitions(), undefined, { count: 2 })["count"]).toBe(2);
    expect(() => resolveCheckerParams(definitions(), null as never)).toThrow(
      "Parameter layer 0 must be a plain object",
    );
  });

  it("rejects unknown parameter keys in every layer", () => {
    expect(() => resolveCheckerParams(definitions(), { extra: true })).toThrow(
      'Unknown parameter "extra"',
    );
    expect(() => resolveCheckerParams(definitions(), {}, { extra: true })).toThrow(
      'Unknown parameter "extra"',
    );
  });

  it("enforces string, finite number, boolean, and JSON types", () => {
    expect(() => resolveCheckerParams(definitions(), { message: 1 as never })).toThrow(
      'Parameter "message" must be string',
    );
    expect(() => resolveCheckerParams(definitions(), { count: "2" })).toThrow(
      'Parameter "count" must be a finite number',
    );
    expect(() => resolveCheckerParams(definitions(), { count: Number.NaN as never })).toThrow(
      'Parameter "count" must be a finite number',
    );
    expect(() =>
      resolveCheckerParams(definitions(), { count: Number.POSITIVE_INFINITY as never }),
    ).toThrow('Parameter "count" must be a finite number');
    expect(() => resolveCheckerParams(definitions(), { enabled: "true" })).toThrow(
      'Parameter "enabled" must be boolean',
    );
    expect(() =>
      resolveCheckerParams(definitions(), { options: { value: undefined } as never }),
    ).toThrow('Parameter "options" must be json');
  });

  it("deep-clones JSON defaults for each resolution", () => {
    const declared = definitions();
    const first = resolveCheckerParams(declared);
    const firstOptions = first["options"] as unknown as {
      nested: (number | { active: boolean })[];
    };
    firstOptions.nested.push(2);
    (firstOptions.nested[1] as { active: boolean }).active = false;

    const second = resolveCheckerParams(declared);
    expect(second["options"]).toEqual({ nested: [1, { active: true }] });
    expect(RAW_DEFINITIONS.options.default).toEqual({ nested: [1, { active: true }] });
    expect(second["options"]).not.toBe(RAW_DEFINITIONS.options.default);
  });

  it("runs custom validators once against the final resolved value", () => {
    const validate = vi.fn((value: number) => {
      if (value < 1) throw new Error("count must be positive");
    });
    const declared = {
      ...RAW_DEFINITIONS,
      count: { type: "number", default: 1, validate },
    } as unknown as ParameterDefinitionMap;

    expect(resolveCheckerParams(declared, { count: 2 }, { count: 3 })["count"]).toBe(3);
    expect(validate).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledWith(3);

    expect(() => resolveCheckerParams(declared, { count: 0 })).toThrow(
      'Parameter "count" validation failed: count must be positive',
    );
  });

  it("finishes merge and type validation before running custom validators", () => {
    const validate = vi.fn();
    const declared = {
      ...RAW_DEFINITIONS,
      count: { type: "number", default: 1, validate },
    } as unknown as ParameterDefinitionMap;

    expect(() => resolveCheckerParams(declared, { count: 2 }, { extra: true })).toThrow(
      'Unknown parameter "extra"',
    );
    expect(validate).not.toHaveBeenCalled();
  });

  it("rejects cyclic and sparse JSON values", () => {
    const options: Record<string, unknown> = {};
    options["self"] = options;
    expect(() => resolveCheckerParams(definitions(), { options: options as never })).toThrow(
      'Parameter "options" must be json',
    );

    expect(() => resolveCheckerParams(definitions(), { options: new Array(1) as never })).toThrow(
      'Parameter "options" must be json',
    );
  });
});

describe("coerceParameterValue", () => {
  it("coerces CLI strings for every parameter type", () => {
    expect(coerceParameterValue({ type: "string" }, "  text  ")).toBe("  text  ");
    expect(coerceParameterValue({ type: "number" }, " 12.5 ")).toBe(12.5);
    expect(coerceParameterValue({ type: "boolean" }, "true")).toBe(true);
    expect(coerceParameterValue({ type: "boolean" }, "false")).toBe(false);
    expect(coerceParameterValue({ type: "json" }, '{"items":[1,true,null]}')).toEqual({
      items: [1, true, null],
    });
  });

  it("rejects malformed numbers, booleans, JSON, and non-string input", () => {
    expect(() => coerceParameterValue({ type: "number" }, "")).toThrow("finite number");
    expect(() => coerceParameterValue({ type: "number" }, "NaN")).toThrow("finite number");
    expect(() => coerceParameterValue({ type: "number" }, "Infinity")).toThrow("finite number");
    expect(() => coerceParameterValue({ type: "boolean" }, "yes")).toThrow('"true" or "false"');
    expect(() => coerceParameterValue({ type: "json" }, "{")).toThrow("valid JSON");
    expect(() => coerceParameterValue({ type: "json" }, "1e400")).toThrow("must be json");
    expect(() => coerceParameterValue({ type: "string" }, 1 as never)).toThrow("must be a string");
  });
});
