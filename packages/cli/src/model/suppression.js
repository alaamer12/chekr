import { aggregateIssues } from "./aggregate.js";
import {
  assertArray,
  assertNonEmptyString,
  canonicalStringify,
  compareStrings,
  isRecord,
  occurrenceKey,
} from "./internal.js";
import { normalizeCanonicalIssue } from "./normalize.js";
import { parseSuppressionDirectives } from "./suppression-directives.js";

function fileText(filesByPath, path) {
  let snapshot;
  if (filesByPath instanceof Map) snapshot = filesByPath.get(path);
  else if (Object.hasOwn(filesByPath, path)) snapshot = filesByPath[path];
  if (snapshot === undefined) return null;
  if (!isRecord(snapshot)) throw new TypeError(`File snapshot for "${path}" must be an object.`);
  if (snapshot.text === null) return null;
  if (typeof snapshot.text !== "string") {
    throw new TypeError(`File snapshot text for "${path}" must be a string or null.`);
  }
  if (snapshot.status === "deleted" || snapshot.status === "unreadable") return null;
  return snapshot.text;
}

function selectorMatches(selectors, issue) {
  const slashIndex = issue.checker.indexOf("/");
  const parentName = slashIndex > 0 ? issue.checker.slice(0, slashIndex) : undefined;
  return (
    selectors.includes("all") ||
    selectors.includes(issue.checker) ||
    (parentName !== undefined && selectors.includes(parentName)) ||
    (issue.issueId !== undefined && selectors.includes(issue.issueId))
  );
}

function buildDirectiveIndex(issues, filesByPath, marker) {
  const paths = new Set(issues.flatMap((issue) => issue.occurrences.map((entry) => entry.file)));
  const directivesByFile = new Map();
  const diagnostics = [];
  for (const path of [...paths].sort(compareStrings)) {
    const text = fileText(filesByPath, path);
    if (text === null) continue;
    const parsed = parseSuppressionDirectives(text, path, marker);
    directivesByFile.set(path, parsed.directivesByLine);
    diagnostics.push(...parsed.diagnostics);
  }
  return { directivesByFile, diagnostics };
}

export function applySuppression(issues, filesByPath, ignoreMarker = "@chekr-ignore") {
  assertArray(issues, "issues");
  assertNonEmptyString(ignoreMarker, "ignoreMarker");
  if (!(filesByPath instanceof Map) && !isRecord(filesByPath)) {
    throw new TypeError("filesByPath must be a Map or a plain object of file snapshots.");
  }

  const normalized = issues
    .map((issue, index) => normalizeCanonicalIssue(issue, `issues[${index}]`))
    .sort(
      (left, right) =>
        compareStrings(left.id, right.id) ||
        compareStrings(canonicalStringify(left), canonicalStringify(right)),
    );
  const { directivesByFile, diagnostics } = buildDirectiveIndex(
    normalized,
    filesByPath,
    ignoreMarker,
  );
  const byId = new Map();
  for (const issue of normalized) {
    const group = byId.get(issue.id);
    if (group) group.push(issue);
    else byId.set(issue.id, [issue]);
  }

  const activeIssues = [];
  const suppressedIssues = [];
  const suppressedOccurrences = [];
  for (const issueId of [...byId.keys()].sort(compareStrings)) {
    const fragments = byId.get(issueId);
    const merged = aggregateIssues(fragments)[0];
    const activeOccurrences = [];
    const matchingOccurrences = [];
    for (const occurrence of merged.occurrences) {
      const selectors =
        occurrence.line === undefined
          ? undefined
          : directivesByFile.get(occurrence.file)?.get(occurrence.line);
      if (selectors && selectorMatches(selectors, merged)) matchingOccurrences.push(occurrence);
      else activeOccurrences.push(occurrence);
    }

    if (matchingOccurrences.length === 0) {
      activeIssues.push(...fragments);
      continue;
    }

    suppressedOccurrences.push(...matchingOccurrences);
    const suppressWholeIssue =
      merged.suppressWhen === "any-occurrence" || activeOccurrences.length === 0;
    if (suppressWholeIssue) {
      suppressedIssues.push(merged);
      continue;
    }

    const activeKeys = new Set(activeOccurrences.map(occurrenceKey));
    for (const fragment of fragments) {
      const remaining = fragment.occurrences.filter((occurrence) =>
        activeKeys.has(occurrenceKey(occurrence)),
      );
      if (remaining.length > 0) activeIssues.push({ ...fragment, occurrences: remaining });
    }
  }

  activeIssues.sort(
    (left, right) =>
      compareStrings(left.id, right.id) ||
      compareStrings(canonicalStringify(left), canonicalStringify(right)),
  );
  suppressedOccurrences.sort((left, right) =>
    compareStrings(occurrenceKey(left), occurrenceKey(right)),
  );
  return { issues: activeIssues, suppressedIssues, suppressedOccurrences, diagnostics };
}
