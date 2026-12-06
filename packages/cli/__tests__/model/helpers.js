import { normalizeCheckerResult } from "../../src/model/index.js";

export function canonicalIssue(overrides = {}) {
  return {
    id: "issue-a",
    checker: "checker-a",
    rule: "rule-a",
    message: "Message A",
    severity: "warning",
    occurrences: [{ file: "src/a.js", line: 1 }],
    ...overrides,
  };
}

export function normalizeIssues(issues, checkerName = "checker-a") {
  return normalizeCheckerResult(checkerName, { issues }).issues;
}

export function presentFile(text, path = "src/a.js") {
  return {
    path,
    text,
    status: "present",
    changed: false,
    contentHash: null,
  };
}
