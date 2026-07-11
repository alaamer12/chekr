import { describe, expect, it } from "bun:test";
import { snakeToCamel } from "../../src/lib/helpers/naming/snake-to-camel.js";

describe("snakeToCamel", () => {
  it("converts snake_case to camelCase", () => {
    expect(snakeToCamel("raw_colors")).toBe("rawColors");
    expect(snakeToCamel("check_raw_colors")).toBe("checkRawColors");
  });
});
