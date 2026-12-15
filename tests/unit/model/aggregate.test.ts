import { describe, expect, it } from "vitest";
import { aggregateIssues } from "../../../src/model/index.ts";
import { canonicalIssue, normalizeIssues } from "../../support/model.ts";

const explicitIssue = {
  issueId: "pair:ab",
  rule: "duplicate-pair",
  message: "Duplicate pair",
  severity: "warning",
  fixStrategy: "merge-functions",
  suppressWhen: "any-occurrence",
  metadata: { pair: ["a", "b"] },
};

describe("aggregateIssues", () => {
  it("merges repeated IDs and deduplicates complete normalized occurrence tuples", () => {
    const complete = {
      file: "src/a.js",
      line: 4,
      column: 2,
      endLine: 5,
      endColumn: 8,
      role: "left",
      functionName: "a",
      snippet: "call(a)",
      metadata: { z: 1, nested: { b: 2, a: 1 } },
    };
    const issues = [
      ...normalizeIssues([
        { ...explicitIssue, occurrences: [complete] },
        {
          ...explicitIssue,
          occurrences: [
            { ...complete, metadata: { nested: { a: 1, b: 2 }, z: 1 } },
            { ...complete, column: 3 },
            { ...complete, role: "right" },
            { ...complete, metadata: { z: 2 } },
          ],
        },
      ]),
    ];

    const result = aggregateIssues(issues);

    expect(result).toHaveLength(1);
    expect(result[0]?.occurrences).toHaveLength(4);
    expect(result[0]?.occurrences.filter((occurrence) => occurrence.column === 2)).toHaveLength(3);
    expect(result[0]?.occurrences.map((occurrence) => occurrence.metadata?.["z"]).sort()).toEqual([
      1, 1, 1, 2,
    ]);
  });

  it("does not use file or line as fallback identity", () => {
    const issues = normalizeIssues([
      {
        rule: "same-rule",
        message: "Same message",
        severity: "info",
        fixStrategy: "same-fix",
        occurrences: [{ file: "src/a.js", line: 1 }],
      },
      {
        rule: "same-rule",
        message: "Same message",
        severity: "info",
        fixStrategy: "same-fix",
        occurrences: [
          { file: "src/a.js", line: 1 },
          { file: "src/b.js", line: 20 },
        ],
      },
    ]);

    const result = aggregateIssues(issues);

    expect(result).toHaveLength(1);
    expect(result[0]?.occurrences).toEqual([
      { file: "src/a.js", line: 1 },
      { file: "src/b.js", line: 20 },
    ]);
  });

  it("keeps distinct pair-scoped IDs separate even at the same location", () => {
    const issues = normalizeIssues([
      { ...explicitIssue, issueId: "pair:ab", occurrences: [{ file: "src/a.js", line: 1 }] },
      { ...explicitIssue, issueId: "pair:ac", occurrences: [{ file: "src/a.js", line: 1 }] },
    ]);
    const result = aggregateIssues(issues);
    expect(result.map((issue) => issue.issueId).sort()).toEqual(["pair:ab", "pair:ac"]);
  });

  it.each([
    ["rule", { rule: "other-rule" }],
    ["message", { message: "Other message" }],
    ["severity", { severity: "error" }],
    ["fixStrategy", { fixStrategy: "other-fix" }],
    ["suppressWhen", { suppressWhen: undefined }],
    ["metadata", { metadata: { pair: ["a", "c"] } }],
  ])("throws for conflicting %s under an explicit ID", (_field, patch) => {
    const issues = normalizeIssues([
      { ...explicitIssue, occurrences: [{ file: "src/a.js", line: 1 }] },
      { ...explicitIssue, ...patch, occurrences: [{ file: "src/b.js", line: 2 }] },
    ]);
    expect(() => aggregateIssues(issues)).toThrow(/Conflicting metadata for explicit issue/);
  });

  it("is deterministic regardless of input order", () => {
    const issues = normalizeIssues([
      { ...explicitIssue, occurrences: [{ file: "src/z.js", line: 9 }] },
      { ...explicitIssue, occurrences: [{ file: "src/a.js", line: 2 }] },
      { ...explicitIssue, issueId: "pair:ac", occurrences: [{ file: "src/b.js", line: 3 }] },
    ]);
    expect(aggregateIssues(issues)).toEqual(aggregateIssues([...issues].reverse()));
  });

  it("merges zero-occurrence repeated issues without inventing locations", () => {
    const issues = normalizeIssues([
      { ...explicitIssue, occurrences: [] },
      { ...explicitIssue, occurrences: [] },
    ]);
    expect(aggregateIssues(issues)).toEqual([{ ...issues[0], occurrences: [] }]);
  });

  it("validates canonical issue input", () => {
    expect(() => aggregateIssues({} as never)).toThrow(TypeError);
    expect(() => aggregateIssues([canonicalIssue({ id: undefined })])).toThrow(TypeError);
  });
});
