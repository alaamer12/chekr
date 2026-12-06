import {
  assertArray,
  canonicalStringify,
  compareStrings,
  deduplicateOccurrences,
} from "./internal.js";
import { normalizeCanonicalIssue } from "./normalize.js";

const METADATA_FIELDS = [
  "checker",
  "issueId",
  "rule",
  "message",
  "severity",
  "fixStrategy",
  "suppressWhen",
  "metadata",
];

function conflictingFields(left, right) {
  return METADATA_FIELDS.filter(
    (field) => canonicalStringify(left[field]) !== canonicalStringify(right[field]),
  );
}

function mergeNormalizedIssues(issues) {
  const first = issues[0];
  const occurrences = issues.flatMap((issue) => issue.occurrences);
  for (const candidate of issues.slice(1)) {
    const conflicts = conflictingFields(first, candidate);
    if (conflicts.length > 0) {
      const kind = first.issueId === undefined ? "issue" : "explicit issue";
      throw new Error(`Conflicting metadata for ${kind} "${first.id}": ${conflicts.join(", ")}.`);
    }
  }
  return { ...first, occurrences: deduplicateOccurrences(occurrences) };
}

export function aggregateIssues(issues) {
  assertArray(issues, "issues");
  const byId = new Map();
  for (const [index, rawIssue] of issues.entries()) {
    const issue = normalizeCanonicalIssue(rawIssue, `issues[${index}]`);
    const group = byId.get(issue.id);
    if (group) group.push(issue);
    else byId.set(issue.id, [issue]);
  }

  return [...byId.values()]
    .map(mergeNormalizedIssues)
    .sort((left, right) => compareStrings(left.id, right.id));
}
