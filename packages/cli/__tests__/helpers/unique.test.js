import { describe, expect, it } from "bun:test";
import { unique } from "../../src/lib/helpers/collection/unique.js";

describe("unique", () => {
  it("removes duplicate values", () => {
    expect(unique([1, 1, 2, 3, 2])).toEqual([1, 2, 3]);
  });
});
