import { describe, expect, test } from "vitest";
import {
  buildIgnoredLines,
  isLineIgnored,
  parseIgnoreDirectives,
} from "../../src/lib/utils/ignore-handler.js";

const MARKER = "@symphony-ignore";

describe("buildIgnoredLines", () => {
  test("returns empty set for source without blocks", () => {
    const lines = ['import { foo } from "bar"', "const x = 1", "export default x"];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.size).toBe(0);
  });

  test("suppresses lines inside block", () => {
    const lines = [
      'import { foo } from "bar"',
      "// ---------- @symphony-ignore-start",
      'import { invoke } from "@tauri-apps/api/core"',
      'const bad = invoke("command")',
      "// ---------- @symphony-ignore-end",
      "export default foo",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(1)).toBe(false);
    expect(ignored.has(2)).toBe(false);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(true);
    expect(ignored.has(5)).toBe(false);
    expect(ignored.has(6)).toBe(false);
  });

  test("handles block without dashes", () => {
    const lines = [
      "const x = 1",
      "// @symphony-ignore-start",
      'const bad = "violation"',
      "// @symphony-ignore-end",
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(3)).toBe(true);
  });

  test("handles unclosed block (suppresses to EOF)", () => {
    const lines = [
      "const x = 1",
      "// @symphony-ignore-start",
      'const bad1 = "violation"',
      'const bad2 = "violation"',
      'const bad3 = "violation"',
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(1)).toBe(false);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(true);
    expect(ignored.has(5)).toBe(true);
  });

  test("handles multiple blocks", () => {
    const lines = [
      "const x = 1",
      "// @symphony-ignore-start",
      'const bad1 = "violation"',
      "// @symphony-ignore-end",
      'const good = "clean"',
      "// @symphony-ignore-start",
      'const bad2 = "violation"',
      "// @symphony-ignore-end",
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(5)).toBe(false);
    expect(ignored.has(7)).toBe(true);
    expect(ignored.has(9)).toBe(false);
  });

  test("nested start is ignored (no nesting support)", () => {
    const lines = [
      "// @symphony-ignore-start",
      'const bad1 = "violation"',
      "// @symphony-ignore-start",
      'const bad2 = "violation"',
      "// @symphony-ignore-end",
      'const good = "clean"',
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(2)).toBe(true);
    expect(ignored.has(4)).toBe(true);
    expect(ignored.has(6)).toBe(false);
  });

  test("handles JSX comment style blocks", () => {
    const lines = [
      "return (",
      "  <Box>",
      "    {/* @symphony-ignore-start */}",
      '    <div className="legacy">',
      "      <span>Old code</span>",
      "    </div>",
      "    {/* @symphony-ignore-end */}",
      "    <Text>New code</Text>",
      "  </Box>",
      ")",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(3)).toBe(false);
    expect(ignored.has(4)).toBe(true);
    expect(ignored.has(5)).toBe(true);
    expect(ignored.has(6)).toBe(true);
    expect(ignored.has(7)).toBe(false);
    expect(ignored.has(8)).toBe(false);
  });

  test("handles JSX comment style with dashes", () => {
    const lines = [
      "return (",
      "  <Flex>",
      "    {/* ---------- @symphony-ignore-start */}",
      '    <div style={{ color: "red" }}>',
      "    {/* ---------- @symphony-ignore-end */}",
      "    <Box color='red'>",
      "  </Flex>",
      ")",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(4)).toBe(true);
    expect(ignored.has(6)).toBe(false);
  });

  test("handles mixed comment styles in same file", () => {
    const lines = [
      'import { Box } from "@symphony/ui"',
      "// @symphony-ignore-start",
      'import { invoke } from "@tauri-apps/api/core"',
      "// @symphony-ignore-end",
      "",
      "export function Component() {",
      "  return (",
      "    <Box>",
      "      {/* @symphony-ignore-start */}",
      '      <div className="old">',
      "      {/* @symphony-ignore-end */}",
      "      <Text>New</Text>",
      "    </Box>",
      "  )",
      "}",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(10)).toBe(true);
    expect(ignored.has(12)).toBe(false);
  });

  test("handles inline start directive (same line as code)", () => {
    const lines = [
      "const x = 1",
      '<div style={{color: "red"}}> {/* @symphony-ignore-start */}',
      '  <span className="old">content</span>',
      "{/* @symphony-ignore-end */}",
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(2)).toBe(true);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(false);
    expect(ignored.has(5)).toBe(false);
  });

  test("handles inline end directive (same line as code)", () => {
    const lines = [
      "const x = 1",
      "{/* @symphony-ignore-start */}",
      '<div className="old">',
      "{/* @symphony-ignore-end */} </div>",
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(2)).toBe(false);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(true);
    expect(ignored.has(5)).toBe(false);
  });

  test("handles both directives inline on same line", () => {
    const lines = [
      "const x = 1",
      '<div style={{color: "red"}}> {/* @symphony-ignore-start */} <span>bad</span> {/* @symphony-ignore-end */} </div>',
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(2)).toBe(true);
    expect(ignored.has(3)).toBe(false);
  });

  test("handles directive with code before it", () => {
    const lines = [
      "const x = 1",
      'const bad = "violation" // @symphony-ignore-start',
      'const bad2 = "violation"',
      "// @symphony-ignore-end",
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(2)).toBe(true);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(false);
  });

  test("handles directive with code after it (JSX only)", () => {
    const lines = [
      "const x = 1",
      "// @symphony-ignore-start",
      'const bad = "violation"',
      "{/* @symphony-ignore-end */} const y = 2",
      "const z = 3",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(true);
    expect(ignored.has(5)).toBe(false);
  });

  test("handles whitespace variations", () => {
    const lines = [
      "const x = 1",
      "   {/*@symphony-ignore-start*/}   ",
      '<div className="old">',
      "   {/*@symphony-ignore-end*/}   ",
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(2)).toBe(false);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(false);
  });

  test("handles multiple inline blocks on consecutive lines", () => {
    const lines = [
      "const x = 1",
      '<div> {/* @symphony-ignore-start */} <span className="bad1">1</span> {/* @symphony-ignore-end */} </div>',
      '<div> {/* @symphony-ignore-start */} <span className="bad2">2</span> {/* @symphony-ignore-end */} </div>',
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines, { marker: MARKER });
    expect(ignored.has(2)).toBe(true);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(4)).toBe(false);
  });

  test("uses @chekr-ignore marker by default", () => {
    const lines = [
      "const x = 1",
      "// @chekr-ignore-start",
      'const bad = "violation"',
      "// @chekr-ignore-end",
      "const y = 2",
    ];
    const ignored = buildIgnoredLines(lines);
    expect(ignored.has(3)).toBe(true);
    expect(ignored.has(1)).toBe(false);
    expect(ignored.has(5)).toBe(false);
  });
});

describe("typed directive metadata", () => {
  test("deduplicates selectors and records source metadata", () => {
    const parsed = parseIgnoreDirectives("const value = 1; // @chekr-ignore foo, foo, 2");

    expect(parsed.directives[0]).toMatchObject({
      sourceType: "inline",
      deprecated: false,
      line: 1,
      column: expect.any(Number),
      rawText: "@chekr-ignore foo, foo, 2",
    });
    expect(parsed.directives[0].selectors).toEqual([
      { kind: "id", value: "foo" },
      { kind: "step", value: 2 },
    ]);
  });

  test("diagnoses missing, ambiguous, and unsupported targets without broadening suppression", () => {
    const parsed = parseIgnoreDirectives(
      "// @chekr-ignore\n// @chekr-ignore foo bar\n// @chekr-ignore foo | bar",
    );

    expect(parsed.directives.every((directive) => directive.selectors.length <= 2)).toBe(true);
    expect(parsed.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "CHEKR002",
      "CHEKR005",
      "CHEKR005",
      "CHEKR005",
      "CHEKR005",
    ]);
  });
});

describe("typed ignore directives", () => {
  test("reports one migration diagnostic for each legacy marker", () => {
    const result = parseIgnoreDirectives([
      "// @chekr-ignore-start",
      "const value = 1",
      "// @chekr-ignore-end",
    ]);
    expect(result.diagnostics).toHaveLength(2);
    expect(result.diagnostics[0]).toMatchObject({
      line: 1,
      column: 1,
      code: "CHEKR001",
      suggestedReplacement: "// @chekr-ignore all",
    });
    expect(result.diagnostics[0].message).toContain("@chekr-ignore all");
  });

  test("deprecates each valid typed directive in a block comment", () => {
    const result = parseIgnoreDirectives(
      "/* @chekr-ignore first\n * @chekr-ignore 2\n */\nconst value = 1;",
    );

    expect(result.directives.filter((directive) => directive.sourceType === "block")).toHaveLength(
      2,
    );
    expect(result.diagnostics.filter((diagnostic) => diagnostic.code === "CHEKR001")).toHaveLength(
      2,
    );
  });

  test("parses ID, number, all, and duplicate selectors", () => {
    const result = parseIgnoreDirectives([
      "const first = 1; // @chekr-ignore color, 2 all color",
      "const second = 2; // @chekr-ignore layout",
    ]);
    expect(result.directives[0].selectors).toEqual([
      { kind: "id", value: "color" },
      { kind: "step", value: 2 },
      "all",
    ]);
    expect(isLineIgnored(result, 1, { checkId: "color", step: 99 })).toBe(true);
    expect(isLineIgnored(result, 2, { checkId: "other", step: 1 })).toBe(false);
  });

  test("stacks directives and does not suppress directive-only lines", () => {
    const result = parseIgnoreDirectives([
      "// @chekr-ignore 1",
      "const value = 1; // @chekr-ignore named",
    ]);
    expect(isLineIgnored(result, 1, { checkId: "anything", step: 1 })).toBe(false);
    expect(isLineIgnored(result, 2, { checkId: "named", step: 3 })).toBe(true);
  });

  test("discovers directives in JSX comments", () => {
    const result = parseIgnoreDirectives("const view = <Box>{/* @chekr-ignore all */value}</Box>;");
    expect(isLineIgnored(result, 1, { checkId: "any", step: 1 })).toBe(true);
  });
});
