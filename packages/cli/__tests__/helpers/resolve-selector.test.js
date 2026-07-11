import { describe, expect, it } from "bun:test";
import {
  resolveStepSelector,
  resolveStepSelectors,
} from "../../src/lib/helpers/steps/resolve-selector.js";

const checks = [
  { id: "check_raw_colors", filename: "check_raw_colors.js", fn() {}, name: "raw-colors", step: 6 },
  { id: "check_imports", filename: "check_imports.js", fn() {}, name: "Imports", step: 9 },
  { id: "check_no_meta", filename: "check_no_meta.js", fn() {} },
];

describe("resolveStepSelector", () => {
  it("resolves an exact id", () => {
    expect(resolveStepSelector("check_raw_colors", checks)).toBe("check_raw_colors");
  });

  it("resolves a bare id without the check_ prefix", () => {
    expect(resolveStepSelector("raw_colors", checks)).toBe("check_raw_colors");
  });

  it("resolves a name case-insensitively", () => {
    expect(resolveStepSelector("RAW-COLORS", checks)).toBe("check_raw_colors");
    expect(resolveStepSelector("imports", checks)).toBe("check_imports");
  });

  it("resolves an explicit step number", () => {
    expect(resolveStepSelector("6", checks)).toBe("check_raw_colors");
    expect(resolveStepSelector(9, checks)).toBe("check_imports");
  });

  it("falls back to 1-based discovery index when no step field matches", () => {
    // check_no_meta has no `step`; index 3 → third check.
    expect(resolveStepSelector("3", checks)).toBe("check_no_meta");
  });

  it("returns null for an unknown selector", () => {
    expect(resolveStepSelector("does_not_exist", checks)).toBeNull();
    expect(resolveStepSelector("", checks)).toBeNull();
    expect(resolveStepSelector(undefined, checks)).toBeNull();
  });
});

describe("resolveStepSelectors", () => {
  it("resolves a mixed list and drops unresolved tokens", () => {
    expect(resolveStepSelectors(["raw_colors", "9", "nope"], checks)).toEqual([
      "check_raw_colors",
      "check_imports",
    ]);
  });

  it("returns an empty array for non-array input", () => {
    expect(resolveStepSelectors(undefined, checks)).toEqual([]);
  });
});
