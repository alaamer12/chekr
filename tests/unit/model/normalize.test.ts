import { describe, expect, it } from "vitest";
import { normalizeCheckerResult } from "../../../src/model/index.ts";
import { must } from "../../support/must.ts";

function firstIssue(checker: string, raw: unknown) {
  return must(normalizeCheckerResult(checker, raw).issues[0], "first normalized issue");
}

const validIssue = {
  rule: "no-raw-color",
  message: "Use a token",
  severity: "error",
  occurrences: [{ file: "src/a.js", line: 2 }],
};
const circularStats: Record<string, unknown> = {};
circularStats["self"] = circularStats;

describe("normalizeCheckerResult", () => {
  it("normalizes the result shape without mutating checker-owned data", () => {
    const raw = {
      issues: [
        {
          ...validIssue,
          message: "  Use a token  ",
          issueId: "raw-color",
          metadata: { z: 2, a: { y: 1, x: 0 } },
          occurrences: [
            { file: "src/a.js", line: 2, metadata: { z: 1, a: 2 } },
            { file: "src/a.js", line: 2, metadata: { a: 2, z: 1 } },
          ],
        },
      ],
      diagnostics: [{ code: "PARSE", message: "Fallback used", file: "src/a.js", line: 1 }],
      stats: { scanned: 3 },
    };
    const before = structuredClone(raw);

    const result = normalizeCheckerResult("  colors  ", raw);

    expect(raw).toEqual(before);
    expect(result).toEqual({
      issues: [
        {
          id: expect.stringMatching(/^issue-[a-f0-9]{24}$/),
          checker: "colors",
          rule: "no-raw-color",
          message: "Use a token",
          severity: "error",
          occurrences: [{ file: "src/a.js", line: 2, metadata: { a: 2, z: 1 } }],
          issueId: "raw-color",
          metadata: { a: { x: 0, y: 1 }, z: 2 },
        },
      ],
      diagnostics: [{ code: "PARSE", message: "Fallback used", file: "src/a.js", line: 1 }],
      stats: { scanned: 3 },
    });
  });

  it("scopes explicit IDs by checker and keeps pair occurrences on one issue", () => {
    const rawIssue = {
      issueId: "pair:ab",
      rule: "duplicate-pair",
      message: "Duplicate pair",
      severity: "warning",
      suppressWhen: "any-occurrence",
      occurrences: [
        { file: "src/b.js", line: 4, role: "right", functionName: "b" },
        { file: "src/a.js", line: 3, role: "left", functionName: "a" },
      ],
    };

    const first = firstIssue("duplicates", { issues: [rawIssue] });
    const second = firstIssue("other-duplicates", { issues: [rawIssue] });

    expect(first.id).not.toBe(second.id);
    expect(first.occurrences.map((occurrence) => occurrence.role)).toEqual(["left", "right"]);
    expect(first.suppressWhen).toBe("any-occurrence");
  });

  it("uses the exact trimmed fallback tuple and never locations or metadata", () => {
    const base = {
      ...validIssue,
      fixStrategy: "use-token",
      metadata: { source: "first" },
    };
    const first = firstIssue("colors", { issues: [base] });
    const equivalent = firstIssue("colors", {
      issues: [
        {
          ...base,
          message: " Use a token ",
          metadata: { source: "second" },
          occurrences: [{ file: "src/other.js", line: 99, column: 7 }],
        },
      ],
    });

    expect(equivalent.id).toBe(first.id);
    expect(first.id).toBe(firstIssue("colors", { issues: [base] }).id);
  });

  it.each([
    ["rule", { rule: "another-rule" }],
    ["message", { message: "Use a different token" }],
    ["message whitespace", { message: "Use  a token" }],
    ["fix strategy", { fixStrategy: "remove-color" }],
    ["severity", { severity: "warning" }],
  ])("includes %s in fallback identity", (_label, patch) => {
    const base = { ...validIssue, fixStrategy: "use-token" };
    const first = firstIssue("colors", { issues: [base] });
    const changed = firstIssue("colors", { issues: [{ ...base, ...patch }] });
    expect(changed.id).not.toBe(first.id);
  });

  it("keeps explicit identity stable when descriptive metadata changes", () => {
    const first = firstIssue("colors", {
      issues: [{ ...validIssue, issueId: "raw-color", message: "First" }],
    });
    const second = firstIssue("colors", {
      issues: [{ ...validIssue, issueId: "raw-color", message: "Second" }],
    });
    expect(second.id).toBe(first.id);
  });

  it("preserves prototype-shaped metadata keys without polluting prototypes", () => {
    const metadata = JSON.parse('{"__proto__":{"polluted":true},"safe":1}');
    const result = normalizeCheckerResult("colors", {
      issues: [{ ...validIssue, metadata }],
      stats: metadata,
    });

    const issueMetadata = must(
      must(result.issues[0], "normalized issue").metadata,
      "issue metadata",
    );
    expect(Object.hasOwn(issueMetadata, "__proto__")).toBe(true);
    expect(Object.getOwnPropertyDescriptor(issueMetadata, "__proto__")?.value).toEqual({
      polluted: true,
    });
    expect(Object.getPrototypeOf(issueMetadata)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(Object.hasOwn(result.stats, "__proto__")).toBe(true);
  });

  it("defaults omitted diagnostics and stats to empty values", () => {
    expect(normalizeCheckerResult("colors", { issues: [] })).toEqual({
      issues: [],
      diagnostics: [],
      stats: {},
    });
  });

  it.each([
    ["null result", null],
    ["array result", []],
    ["missing issues", {}],
    ["non-array issues", { issues: {} }],
    ["null issue", { issues: [null] }],
    ["missing rule", { issues: [{ ...validIssue, rule: undefined }] }],
    ["blank message", { issues: [{ ...validIssue, message: "  " }] }],
    ["missing severity", { issues: [{ ...validIssue, severity: undefined }] }],
    ["invalid severity", { issues: [{ ...validIssue, severity: "fatal" }] }],
    ["missing occurrences", { issues: [{ ...validIssue, occurrences: undefined }] }],
    ["invalid occurrence file", { issues: [{ ...validIssue, occurrences: [{}] }] }],
    [
      "invalid occurrence line",
      { issues: [{ ...validIssue, occurrences: [{ file: "a", line: 0 }] }] },
    ],
    ["invalid suppressWhen", { issues: [{ ...validIssue, suppressWhen: "always" }] }],
    ["invalid diagnostics", { issues: [], diagnostics: {} }],
    ["invalid diagnostic", { issues: [], diagnostics: [{ message: 4 }] }],
    ["invalid stats", { issues: [], stats: [] }],
    ["non-JSON metadata", { issues: [{ ...validIssue, metadata: { value: Number.NaN } }] }],
    ["circular metadata", { issues: [], stats: circularStats }],
  ])("rejects %s", (_label, rawResult) => {
    expect(() => normalizeCheckerResult("colors", rawResult)).toThrow(TypeError);
  });

  it("rejects an empty checker name", () => {
    expect(() => normalizeCheckerResult("  ", { issues: [] })).toThrow(TypeError);
  });
});
