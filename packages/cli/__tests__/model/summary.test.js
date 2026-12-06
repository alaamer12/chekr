import { describe, expect, it } from "vitest";
import { aggregateIssues, applySuppression, deriveSummary } from "../../src/model/index.js";
import { canonicalIssue, presentFile } from "./helpers.js";

describe("deriveSummary", () => {
  it("derives counts from canonical active issues", () => {
    const issues = [
      canonicalIssue({
        id: "a",
        occurrences: [
          { file: "src/a.js", line: 1 },
          { file: "src/b.js", line: 2 },
          { file: "src/a.js", line: 3 },
        ],
      }),
      canonicalIssue({ id: "b", occurrences: [] }),
    ];
    const summary = deriveSummary(
      [
        { name: "checker-a", status: "failed", issueIds: ["a", "b", "not-an-issue-count"] },
        { name: "checker-b", status: "error", issueIds: [] },
      ],
      issues,
      [{ checker: "checker-b", message: "Failed" }],
      [canonicalIssue({ id: "suppressed" }), canonicalIssue({ id: "suppressed" })],
      [
        { file: "src/a.js", line: 9 },
        { file: "src/c.js", line: 1 },
        { file: "src/c.js", line: 1 },
      ],
    );

    expect(summary).toEqual({
      checkers: 2,
      issues: 2,
      occurrences: 3,
      affectedFiles: 2,
      errors: 1,
      suppressedIssues: 1,
      suppressedOccurrences: 3,
    });
  });

  it("keeps suppression counts correct across repeated pre-aggregation fragments", () => {
    const source = [
      "const a = 1; // @chekr-ignore all",
      "const b = 2;",
      "const c = 3; // @chekr-ignore all",
    ].join("\n");
    const fragments = [1, 2, 3].map((line) =>
      canonicalIssue({
        id: "repeated",
        issueId: "repeated",
        occurrences: [{ file: "src/a.js", line }],
      }),
    );
    const suppression = applySuppression(fragments, { "src/a.js": presentFile(source) });
    const issues = aggregateIssues(suppression.issues);

    expect(
      deriveSummary(
        [],
        issues,
        [],
        suppression.suppressedIssues,
        suppression.suppressedOccurrences,
      ),
    ).toEqual({
      checkers: 0,
      issues: 1,
      occurrences: 1,
      affectedFiles: 1,
      errors: 0,
      suppressedIssues: 0,
      suppressedOccurrences: 2,
    });
  });

  it("counts a relationally suppressed issue once and only its matched occurrences", () => {
    const relational = canonicalIssue({
      id: "pair",
      issueId: "pair:ab",
      suppressWhen: "any-occurrence",
      occurrences: [
        { file: "src/a.js", line: 1, role: "left" },
        { file: "src/b.js", line: 2, role: "right" },
      ],
    });
    const suppression = applySuppression([relational], {
      "src/a.js": presentFile("const a = 1; // @chekr-ignore pair:ab"),
    });

    expect(
      deriveSummary(
        [],
        suppression.issues,
        [],
        suppression.suppressedIssues,
        suppression.suppressedOccurrences,
      ),
    ).toEqual({
      checkers: 0,
      issues: 0,
      occurrences: 0,
      affectedFiles: 0,
      errors: 0,
      suppressedIssues: 1,
      suppressedOccurrences: 1,
    });
  });

  it("returns zero counts for an empty run", () => {
    expect(deriveSummary([], [], [], [], [])).toEqual({
      checkers: 0,
      issues: 0,
      occurrences: 0,
      affectedFiles: 0,
      errors: 0,
      suppressedIssues: 0,
      suppressedOccurrences: 0,
    });
  });

  it("validates count inputs", () => {
    expect(() => deriveSummary({}, [], [], [], [])).toThrow(TypeError);
    expect(() => deriveSummary([], {}, [], [], [])).toThrow(TypeError);
    expect(() => deriveSummary([], [], {}, [], [])).toThrow(TypeError);
    expect(() => deriveSummary([], [], [], {}, [])).toThrow(TypeError);
    expect(() => deriveSummary([], [], [], [], {})).toThrow(TypeError);
  });
});
