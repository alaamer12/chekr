import { normalizeCheckerResult } from "../../src/model/index.ts";
import type { CanonicalIssue, FileSnapshot } from "../../src/types/index.ts";

export function canonicalIssue(overrides: Record<string, unknown> = {}): CanonicalIssue {
  return {
    id: "issue-a",
    checker: "checker-a",
    rule: "rule-a",
    message: "Message A",
    severity: "warning",
    occurrences: [{ file: "src/a.js", line: 1 }],
    ...overrides,
  } as unknown as CanonicalIssue;
}

export function normalizeIssues(issues: unknown, checkerName = "checker-a") {
  return normalizeCheckerResult(checkerName, { issues }).issues;
}

export function presentFile(text: string, path = "src/a.js"): FileSnapshot {
  return {
    path,
    text,
    status: "present",
    changed: false,
    contentHash: null,
  } as unknown as FileSnapshot;
}
