import { describe, expect, it } from "bun:test";
import { normalizePosixPath } from "../../src/lib/helpers/path/normalize-posix-path.js";

describe("normalizePosixPath", () => {
  it("converts backslashes to forward slashes", () => {
    expect(normalizePosixPath("src\\components\\App.tsx")).toBe("src/components/App.tsx");
  });
});
