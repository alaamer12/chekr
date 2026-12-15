import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { formatAgentJson, renderTerminal } from "../../../src/reporters/index.ts";
import type { RunResult } from "../../../src/types/index.ts";
import { must } from "../../support/must.ts";

function goldenPath(name: string) {
  return fileURLToPath(new URL(`./goldens/${name}`, import.meta.url));
}

function createResult(overrides: Record<string, unknown> = {}): RunResult {
  return {
    schemaVersion: 1,
    status: "passed",
    passed: true,
    summary: {
      checkers: 0,
      issues: 0,
      occurrences: 0,
      affectedFiles: 0,
      errors: 0,
      suppressedIssues: 0,
      suppressedOccurrences: 0,
    },
    checkers: [],
    issues: [],
    groups: [],
    errors: [],
    diagnostics: [],
    tree: [],
    warnings: [],
    ...overrides,
  } as unknown as RunResult;
}

function createIssueResult() {
  return createResult({
    status: "failed",
    passed: false,
    summary: {
      checkers: 3,
      issues: 2,
      occurrences: 4,
      affectedFiles: 4,
      errors: 0,
      suppressedIssues: 1,
      suppressedOccurrences: 2,
    },
    checkers: [
      { name: "no-raw-colors", status: "failed", issueIds: ["raw-color"] },
      { name: "naming", status: "failed", issueIds: ["bad-name"] },
      { name: "later", status: "skipped", issueIds: [], reason: "fail-fast" },
    ],
    issues: [
      {
        id: "raw-color",
        checker: "no-raw-colors",
        rule: "raw-color",
        message: "Raw color literals are not allowed.",
        severity: "error",
        fixStrategy: "use-design-token",
        occurrences: [
          {
            file: "src/zeta.js",
            line: 9,
            column: 3,
            snippet: 'const color = "#fff";',
          },
          {
            file: "src/alpha.js",
            line: 4,
            column: 7,
            snippet: 'const color = "#fff";',
          },
          {
            file: "src/middle.js",
            line: 6,
            column: 5,
            snippet: 'const color = "#fff";',
          },
        ],
      },
      {
        id: "bad-name",
        checker: "naming",
        rule: "file-naming",
        message: "Use kebab-case file names.",
        severity: "warning",
        fixStrategy: "rename-file",
        occurrences: [
          {
            file: "test/alpha.test.js",
            line: 2,
            column: 1,
            role: "definition",
            functionName: "alpha",
            snippet: "function alpha() {}",
          },
        ],
      },
    ],
    groups: [
      { id: "raw-colors", kind: "rule", issueIds: ["raw-color"] },
      { id: "file-names", kind: "rule", issueIds: ["bad-name"] },
    ],
  });
}

function createErrorResult() {
  return createResult({
    status: "failed",
    passed: false,
    summary: {
      checkers: 3,
      issues: 0,
      occurrences: 0,
      affectedFiles: 0,
      errors: 1,
      suppressedIssues: 0,
      suppressedOccurrences: 0,
    },
    checkers: [
      { name: "broken", status: "error", issueIds: [] },
      { name: "not-run", status: "skipped", issueIds: [], reason: "fail-fast" },
      { name: "parser", status: "passed", issueIds: [] },
    ],
    errors: [
      {
        checker: "broken",
        message: "Checker threw an exception.",
        stack: "Error:Checker threw an exception.",
      },
    ],
    diagnostics: [
      {
        code: "partial-scan",
        message: "Some files could not be parsed.",
        file: "src/a.js",
        line: 4,
      },
    ],
  });
}

describe("agent JSON reporter", () => {
  it("emits the canonical payload once as compact single-line JSON", () => {
    const result = createIssueResult();
    const output = formatAgentJson(result);
    const parsed = JSON.parse(output);

    expect(output).not.toContain("\n");
    expect(Object.keys(parsed)).toEqual([
      "schemaVersion",
      "status",
      "passed",
      "summary",
      "tree",
      "checkers",
      "issues",
      "groups",
      "errors",
      "warnings",
      "diagnostics",
    ]);
    expect(parsed).toEqual(result);
    expect(parsed.checkers[0]).not.toHaveProperty("issues");
    expect(parsed.groups[0]).not.toHaveProperty("issues");
  });

  it("matches the agent JSON golden for multiple files and an unrelated issue", async () => {
    await expect(formatAgentJson(createIssueResult())).toMatchFileSnapshot(
      goldenPath("agent-issues.json"),
    );
  });

  it.each([
    ["empty", "agent-empty.json", createResult()],
    [
      "passing",
      "agent-pass.json",
      createResult({
        summary: {
          checkers: 1,
          issues: 0,
          occurrences: 0,
          affectedFiles: 0,
          errors: 0,
          suppressedIssues: 0,
          suppressedOccurrences: 0,
        },
        checkers: [{ name: "clean", status: "passed", issueIds: [] }],
      }),
    ],
    ["error and skipped", "agent-error.json", createErrorResult()],
  ])("matches the %s agent JSON golden", async (_name, filename, result) => {
    await expect(formatAgentJson(result)).toMatchFileSnapshot(goldenPath(filename));
  });
});

describe("terminal reporter", () => {
  it("matches the grouped multi-file issue golden", async () => {
    await expect(renderTerminal(createIssueResult())).toMatchFileSnapshot(
      goldenPath("terminal-issues.txt"),
    );
  });

  it.each([
    ["empty", "terminal-empty.txt", createResult()],
    [
      "passing",
      "terminal-pass.txt",
      createResult({
        summary: {
          checkers: 1,
          issues: 0,
          occurrences: 0,
          affectedFiles: 0,
          errors: 0,
          suppressedIssues: 0,
          suppressedOccurrences: 0,
        },
        checkers: [{ name: "clean", status: "passed", issueIds: [] }],
      }),
    ],
    ["error and skipped", "terminal-error.txt", createErrorResult()],
  ])("matches the %s terminal golden", async (_name, filename, result) => {
    await expect(renderTerminal(result)).toMatchFileSnapshot(goldenPath(filename));
  });

  it("orders occurrences by location regardless of their input order", () => {
    const result = createIssueResult();
    const reordered = {
      ...result,
      issues: result.issues.map((issue) => ({
        ...issue,
        occurrences: [...issue.occurrences].reverse(),
      })),
    };

    expect(renderTerminal(reordered)).toBe(renderTerminal(result));
    expect(renderTerminal(result)).toBe(renderTerminal(result));
  });

  it("adds ANSI styling only when color is enabled", () => {
    const plain = renderTerminal(createIssueResult(), { color: false });
    const colored = renderTerminal(createIssueResult(), { color: true });

    expect(plain).not.toContain("\u001B[");
    expect(colored).toContain("\u001B[");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: The assertion strips ANSI styling.
    expect(colored.replace(/\x1B\[[0-9;]*m/g, "")).toBe(plain);
  });

  it("neutralizes terminal control sequences from checker content", () => {
    const result = createIssueResult();
    const issue = result.issues[0] as unknown as {
      message: string;
      occurrences: { snippet: string }[];
    };
    issue.message = "Bad \u001B[31mred\u001B[0m\nmessage.";
    must(issue.occurrences[1], "second occurrence").snippet =
      "\u001B[32mconst color = red;\u001B[0m";
    const output = renderTerminal(result, { color: true });

    expect(output).not.toContain("\u001B[31m");
    expect(output).not.toContain("\u001B[32m");
    expect(output).toContain("Bad red message.");
    expect(output).toContain("const color = red;");
  });

  it("renders issues without groups and issues without active occurrences", () => {
    const result = createIssueResult();
    const mutable = result as unknown as {
      groups: unknown[];
      issues: { occurrences: unknown[] }[];
    };
    mutable.groups = [];
    must(mutable.issues[0], "first issue").occurrences = [];

    const output = renderTerminal(result);
    expect(output).toContain("ISSUES");
    expect(output).toContain("No active occurrences.");
    expect(output.match(/Raw color literals are not allowed\./g)).toHaveLength(1);
    expect(output.match(/Use kebab-case file names\./g)).toHaveLength(1);
  });

  it("does not mutate the result or write to process streams", () => {
    const result = createIssueResult();
    const original = structuredClone(result);
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const consoleMethods = (["log", "info", "warn", "error"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation((() => {}) as never),
    );

    try {
      formatAgentJson(result);
      renderTerminal(result);
      renderTerminal(result, { color: true });

      expect(result).toEqual(original);
      expect(stdout).not.toHaveBeenCalled();
      expect(stderr).not.toHaveBeenCalled();
      for (const method of consoleMethods) expect(method).not.toHaveBeenCalled();
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      for (const method of consoleMethods) method.mockRestore();
    }
  });
});
