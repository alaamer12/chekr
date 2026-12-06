import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { run } from "../../src/core/engine.js";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const exampleDirectory = resolve(testDirectory, "../../../../examples/snduk-migration");

describe("Snduk checker migration", () => {
  it("executes every migrated checker through the vNext engine", async () => {
    const result = await run({ cwd: exampleDirectory, invocation: "review" });

    expect(result.checkers).toHaveLength(35);
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.checkers.every((checker) => checker.status !== "error")).toBe(true);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.checkers.map((checker) => checker.name)).toEqual(
      expect.arrayContaining([
        "function-duplication",
        "check_duplicate_conditionals",
        "check_translation_keys",
        "check_react_handlers",
      ]),
    );
  }, 60_000);
});
