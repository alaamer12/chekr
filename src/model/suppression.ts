import type {
  CanonicalIssue,
  CanonicalIssueId,
  Diagnostic,
  FileSnapshot,
  LineNumber,
  Occurrence,
} from "../types/index.ts";
import { aggregateIssues } from "./aggregate.ts";
import {
  assertArray,
  assertNonEmptyString,
  canonicalStringify,
  compareStrings,
  isRecord,
  occurrenceKey,
} from "./internal.ts";
import { normalizeCanonicalIssue } from "./normalize.ts";
import { parseSuppressionDirectives } from "./suppression-directives.ts";

export type FileSnapshotLookup =
  | ReadonlyMap<string, FileSnapshot>
  | Readonly<Record<string, FileSnapshot>>;

function fileText(filesByPath: FileSnapshotLookup, path: string): string | null {
  let snapshot: FileSnapshot | undefined;
  if (filesByPath instanceof Map) snapshot = filesByPath.get(path);
  else if (Object.hasOwn(filesByPath, path)) {
    snapshot = (filesByPath as Readonly<Record<string, FileSnapshot>>)[path];
  }
  if (snapshot === undefined) return null;
  if (!isRecord(snapshot)) throw new TypeError(`File snapshot for "${path}" must be an object.`);
  if (snapshot.status !== "present") return null;
  if (typeof snapshot.text !== "string") {
    throw new TypeError(`File snapshot text for "${path}" must be a string or null.`);
  }
  return snapshot.text;
}

function selectorMatches(selectors: readonly string[], issue: CanonicalIssue): boolean {
  const slashIndex = issue.checker.indexOf("/");
  const parentName = slashIndex > 0 ? issue.checker.slice(0, slashIndex) : undefined;
  return (
    selectors.includes("all") ||
    selectors.includes(issue.checker) ||
    (parentName !== undefined && selectors.includes(parentName)) ||
    (issue.issueId !== undefined && selectors.includes(issue.issueId))
  );
}

export type SuppressionDirectiveLookup = (
  file: FileSnapshot,
  marker: string,
) => import("./suppression-directives.ts").ParsedSuppressionResult | undefined;

function getSnapshot(filesByPath: FileSnapshotLookup, path: string): FileSnapshot | undefined {
  if (filesByPath instanceof Map) return filesByPath.get(path);
  if (Object.hasOwn(filesByPath, path)) {
    return (filesByPath as Readonly<Record<string, FileSnapshot>>)[path];
  }
  return undefined;
}

function buildDirectiveIndex(
  issues: readonly CanonicalIssue[],
  filesByPath: FileSnapshotLookup,
  marker: string,
  cachedLookup?: SuppressionDirectiveLookup,
): {
  readonly directivesByFile: ReadonlyMap<string, ReadonlyMap<LineNumber, readonly string[]>>;
  readonly diagnostics: readonly Diagnostic[];
} {
  const paths = new Set(issues.flatMap((issue) => issue.occurrences.map((entry) => entry.file)));
  const directivesByFile = new Map<string, ReadonlyMap<LineNumber, readonly string[]>>();
  const diagnostics: Diagnostic[] = [];
  for (const path of [...paths].sort(compareStrings)) {
    const snapshot = getSnapshot(filesByPath, path);
    if (snapshot !== undefined && cachedLookup !== undefined) {
      const cached = cachedLookup(snapshot, marker);
      if (cached !== undefined) {
        directivesByFile.set(path, cached.directivesByLine);
        diagnostics.push(...cached.diagnostics);
        continue;
      }
    }
    const text = fileText(filesByPath, path);
    if (text === null) continue;
    const parsed = parseSuppressionDirectives(text, path, marker);
    directivesByFile.set(path, parsed.directivesByLine);
    diagnostics.push(...parsed.diagnostics);
  }
  return { directivesByFile, diagnostics };
}

export interface SuppressionOutcome {
  readonly issues: readonly CanonicalIssue[];
  readonly suppressedIssues: readonly CanonicalIssue[];
  readonly suppressedOccurrences: readonly Occurrence[];
  readonly diagnostics: readonly Diagnostic[];
}

export function applySuppression(
  issues: readonly CanonicalIssue[],
  filesByPath: FileSnapshotLookup,
  ignoreMarker = "@chekr-ignore",
  cachedLookup?: SuppressionDirectiveLookup,
): SuppressionOutcome {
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
    cachedLookup,
  );
  const byId = new Map<CanonicalIssueId, CanonicalIssue[]>();
  for (const issue of normalized) {
    const group = byId.get(issue.id);
    if (group !== undefined) group.push(issue);
    else byId.set(issue.id, [issue]);
  }

  const activeIssues: CanonicalIssue[] = [];
  const suppressedIssues: CanonicalIssue[] = [];
  const suppressedOccurrences: Occurrence[] = [];

  for (const issueId of [...byId.keys()].sort(compareStrings)) {
    const fragments = byId.get(issueId);
    if (fragments === undefined) {
      throw new Error(`Missing suppression fragments for ${issueId}.`);
    }
    const merged = aggregateIssues(fragments)[0];
    if (merged === undefined) {
      throw new Error(`aggregateIssues produced no result for ${issueId}.`);
    }
    const activeOccurrences: Occurrence[] = [];
    const matchingOccurrences: Occurrence[] = [];

    for (const occurrence of merged.occurrences) {
      const selectors =
        occurrence.line === undefined
          ? undefined
          : directivesByFile.get(occurrence.file)?.get(occurrence.line);
      if (selectors !== undefined && selectorMatches(selectors, merged)) {
        matchingOccurrences.push(occurrence);
      } else {
        activeOccurrences.push(occurrence);
      }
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
