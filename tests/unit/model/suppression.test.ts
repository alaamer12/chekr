import { describe, expect, it } from "vitest";
import { aggregateIssues, applySuppression } from "../../../src/model/index.ts";
import type { FileSnapshot } from "../../../src/types/index.ts";
import { canonicalIssue, presentFile } from "../../support/model.ts";

function issue(id: string, line: number, overrides: Record<string, unknown> = {}) {
  return canonicalIssue({
    id: `issue-${id}`,
    issueId: id,
    occurrences: [{ file: "src/a.js", line }],
    ...overrides,
  });
}

describe("applySuppression", () => {
  it("matches all, checker names, and issueIds on the same line", () => {
    const source = [
      "const a = 1; // @chekr-ignore all",
      "const b = 2; // @chekr-ignore checker-a",
      "const c = 3; // @chekr-ignore issue-one",
      "const d = 4; // @chekr-ignore other",
      "const e = 5;",
    ].join("\n");
    const issues = [
      issue("all-issue", 1),
      issue("checker-issue", 2),
      issue("issue-one", 3),
      issue("unmatched-issue", 4),
      issue("no-directive", 5),
      issue("other-checker", 2, { checker: "checker-b", issueId: "other-issue" }),
    ];

    const result = applySuppression(issues, { "src/a.js": presentFile(source) });

    expect(result.issues.map((entry) => entry.id)).toEqual([
      "issue-no-directive",
      "issue-other-checker",
      "issue-unmatched-issue",
    ]);
    expect(result.suppressedIssues.map((entry) => entry.id)).toEqual([
      "issue-all-issue",
      "issue-checker-issue",
      "issue-issue-one",
    ]);
    expect(result.suppressedOccurrences).toHaveLength(3);
    expect(result.diagnostics).toEqual([]);
  });

  it("supports custom markers, comma lists, and same-line block comments", () => {
    const source = [
      "const a = 1; // @custom-ignore other, checker-a",
      "const b = 2; /* @custom-ignore b */",
    ].join("\n");
    const result = applySuppression(
      [issue("a", 1), issue("b", 2)],
      new Map([["src/a.js", presentFile(source)]]),
      "@custom-ignore",
    );

    expect(result.issues).toEqual([]);
    expect(result.suppressedIssues).toHaveLength(2);
    expect(result.diagnostics).toEqual([]);
  });

  it("does not propagate directives to later lines or implement legacy blocks", () => {
    const source = [
      "// @chekr-ignore all",
      "const a = 1;",
      "// @chekr-ignore-start",
      "const b = 2;",
      "// @chekr-ignore-end",
      "const c = 3; // @chekr-ignore-next",
      "const d = 4;",
    ].join("\n");
    const result = applySuppression([issue("a", 2), issue("b", 4), issue("c", 6), issue("d", 7)], {
      "src/a.js": presentFile(source),
    });

    expect(result.issues).toHaveLength(4);
    expect(result.suppressedIssues).toEqual([]);
    expect(result.diagnostics.map((entry) => entry.code)).toEqual(["SUP-105", "SUP-105"]);
  });

  it("ignores marker text in strings, templates, and regex literals", () => {
    const source = [
      'const a = "// @chekr-ignore all";',
      "const b = `// @chekr-ignore all`;",
      "const c = /[//] @chekr-ignore all/;",
    ].join("\n");
    const result = applySuppression([issue("a", 1), issue("b", 2), issue("c", 3)], {
      "src/a.js": presentFile(source),
    });
    expect(result.issues).toHaveLength(3);
    expect(result.suppressedOccurrences).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it("filters occurrences by default and keeps a partially suppressed issue", () => {
    const source = "const a = 1; // @chekr-ignore all\nconst b = 2;";
    const original = canonicalIssue({
      occurrences: [
        { file: "src/a.js", line: 1 },
        { file: "src/a.js", line: 2 },
      ],
    });
    const before = structuredClone(original);

    const result = applySuppression([original], { "src/a.js": presentFile(source) });

    expect(original).toEqual(before);
    expect(result.issues).toEqual([{ ...original, occurrences: [{ file: "src/a.js", line: 2 }] }]);
    expect(result.suppressedIssues).toEqual([]);
    expect(result.suppressedOccurrences).toEqual([{ file: "src/a.js", line: 1 }]);
  });

  it("moves an issue to suppressedIssues only when all of its occurrences are suppressed", () => {
    const source = ["const a = 1; // @chekr-ignore all", "const b = 2; // @chekr-ignore all"].join(
      "\n",
    );
    const result = applySuppression([issue("repeated", 1), issue("repeated", 2)], {
      "src/a.js": presentFile(source),
    });

    expect(result.issues).toEqual([]);
    expect(result.suppressedIssues).toHaveLength(1);
    expect(result.suppressedIssues[0]?.occurrences).toEqual([
      { file: "src/a.js", line: 1 },
      { file: "src/a.js", line: 2 },
    ]);
    expect(result.suppressedOccurrences).toHaveLength(2);
  });

  it("coordinates repeated fragments before aggregation for issue-level counts", () => {
    const source = "const a = 1; // @chekr-ignore all\nconst b = 2;";
    const result = applySuppression(
      [issue("repeated", 1), issue("repeated", 2), issue("repeated", 2)],
      { "src/a.js": presentFile(source) },
    );
    const canonical = aggregateIssues(result.issues);

    expect(result.suppressedIssues).toEqual([]);
    expect(result.suppressedOccurrences).toHaveLength(1);
    expect(canonical).toHaveLength(1);
    expect(canonical[0]?.occurrences).toEqual([{ file: "src/a.js", line: 2 }]);
  });

  it("suppresses a whole relational issue when any occurrence matches", () => {
    const source = "const left = a; // @chekr-ignore pair:ab\nconst right = b;";
    const relational = canonicalIssue({
      id: "issue-pair",
      issueId: "pair:ab",
      suppressWhen: "any-occurrence",
      occurrences: [
        { file: "src/a.js", line: 1, role: "left" },
        { file: "src/a.js", line: 2, role: "right" },
      ],
    });

    const result = applySuppression([relational], { "src/a.js": presentFile(source) });

    expect(result.issues).toEqual([]);
    expect(result.suppressedIssues).toEqual([relational]);
    expect(result.suppressedOccurrences).toEqual([{ file: "src/a.js", line: 1, role: "left" }]);
  });

  it("does not suppress occurrences without a line", () => {
    const original = canonicalIssue({ occurrences: [{ file: "src/a.js", role: "left" }] });
    const result = applySuppression([original], {
      "src/a.js": presentFile("// @chekr-ignore all"),
    });
    expect(result.issues).toEqual([original]);
    expect(result.suppressedOccurrences).toEqual([]);
  });

  it("reports malformed directives without discarding valid selectors", () => {
    const source = [
      "// @chekr-ignore",
      "const a = 1; // @chekr-ignore checker-a | other",
      "const b = 2; // @chekr-ignore checker-a other",
      "const c = 3; // @chekr-ignore checker-a,",
    ].join("\n");
    const result = applySuppression([issue("a", 2), issue("b", 3), issue("c", 4)], {
      "src/a.js": presentFile(source),
    });

    expect(result.issues).toEqual([]);
    expect(result.diagnostics.map((entry) => entry.code)).toEqual([
      "SUP-101",
      "SUP-102",
      "SUP-103",
      "SUP-104",
      "SUP-103",
      "SUP-102",
    ]);
  });

  it("tracks CRLF lines after multiline comments", () => {
    const source = [
      "/* heading",
      " * detail",
      " */",
      "const a = 1; // @chekr-ignore all",
      "const b = 2;",
    ].join("\r\n");
    const result = applySuppression([issue("a", 4), issue("b", 5)], {
      "src/a.js": presentFile(source),
    });

    expect(result.issues.map((entry) => entry.id)).toEqual(["issue-b"]);
    expect(result.suppressedIssues.map((entry) => entry.id)).toEqual(["issue-a"]);
    expect(result.diagnostics).toEqual([]);
  });

  it("leaves findings active when source snapshots are unavailable", () => {
    const original = issue("a", 1);
    expect(applySuppression([original], {}).issues).toEqual([original]);
    expect(
      applySuppression([original], {
        "src/a.js": { ...presentFile(""), status: "unreadable" } as unknown as FileSnapshot,
      }).issues,
    ).toEqual([original]);
  });

  it("does not resolve inherited object properties as file snapshots", () => {
    const original = canonicalIssue({ occurrences: [{ file: "toString", line: 1 }] });
    expect(applySuppression([original], {}).issues).toEqual([original]);
  });

  it("validates its inputs", () => {
    expect(() => applySuppression({} as never, {} as never)).toThrow(TypeError);
    expect(() => applySuppression([], [] as never)).toThrow(TypeError);
    expect(() => applySuppression([], {} as never, "")).toThrow(TypeError);
  });
});
