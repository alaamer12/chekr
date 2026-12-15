import { describe, expect, it } from "vitest";
import { aggregateIssues, applySuppression, deriveSummary } from "../../../src/model/index.ts";
import type { CheckerSummary, Occurrence, SerializedError } from "../../../src/types/index.ts";
import { canonicalIssue, presentFile } from "../../support/model.ts";

describe("deriveSummary", () => {
  it("derives counts from canonical active issues", () => {
    const issues = [
      canonicalIssue({
        id: "issue-a",
        occurrences: [
          { file: "src/a.js", line: 1 },
          { file: "src/b.js", line: 2 },
          { file: "src/a.js", line: 3 },
        ],
      }),
      canonicalIssue({ id: "issue-b", occurrences: [] }),
    ];
    const summary = deriveSummary(
      [
        { name: "checker-a", status: "failed", issueIds: ["a", "b", "not-an-issue-count"] },
        { name: "checker-b", status: "error", issueIds: [] },
      ] as unknown as CheckerSummary[],
      issues,
      [{ checker: "checker-b", message: "Failed" }] as unknown as SerializedError[],
      [canonicalIssue({ id: "issue-suppressed" }), canonicalIssue({ id: "issue-suppressed" })],
      [
        { file: "src/a.js", line: 9 },
        { file: "src/c.js", line: 1 },
        { file: "src/c.js", line: 1 },
      ] as unknown as Occurrence[],
    );

    expect(summary).toEqual({
      checkers: 2,
      issues: 2,
      occurrences: 3,
      affectedFiles: 2,
      errors: 1,
      suppressedIssues: 1,
      suppressedOccurrences: 3,
      warnings: 0,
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
        id: "issue-repeated",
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
      warnings: 0,
    });
  });

  it("counts a relationally suppressed issue once and only its matched occurrences", () => {
    const relational = canonicalIssue({
      id: "issue-pair",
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
      warnings: 0,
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
      warnings: 0,
    });
  });

  it("validates count inputs", () => {
    expect(() => deriveSummary({} as never, [], [], [], [])).toThrow(TypeError);
    expect(() => deriveSummary([], {} as never, [], [], [])).toThrow(TypeError);
    expect(() => deriveSummary([], [], {} as never, [], [])).toThrow(TypeError);
    expect(() => deriveSummary([], [], [], {} as never, [])).toThrow(TypeError);
    expect(() => deriveSummary([], [], [], [], {} as never)).toThrow(TypeError);
  });
});
