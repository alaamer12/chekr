import {
  type CanonicalIssue,
  type CanonicalIssueId,
  type ExplicitGroupingMode,
  type GroupingConfig,
  type GroupKind,
  type IssueGroup,
  isExplicitGroupingMode,
  type Severity,
  toCanonicalGroupId,
} from "../types/index.ts";
import { aggregateIssues } from "./aggregate.ts";
import {
  assertRecord,
  canonicalStringify,
  compareStrings,
  deterministicId,
  isRecord,
} from "./internal.ts";

const AUTO_GROUP_WEIGHTS = Object.freeze({
  checker: 30,
  identityNamespace: 20,
  rule: 25,
  fixStrategy: 20,
  fileOverlap: 20,
  occurrenceVolume: 10,
  occurrenceDistribution: 10,
});
const AUTO_GROUP_THRESHOLD = 50;

function groupFromIssueIds(kind: GroupKind, issueIds: readonly CanonicalIssueId[]): IssueGroup {
  const ids = [...issueIds].sort(compareStrings);
  return {
    id: toCanonicalGroupId(deterministicId("group", [kind, ids])),
    kind,
    issueIds: ids,
  };
}

function explicitGroups(
  issues: readonly CanonicalIssue[],
  grouping: "none" | { readonly by: ExplicitGroupingMode },
): readonly IssueGroup[] {
  if (grouping === "none") return issues.map((issue) => groupFromIssueIds("none", [issue.id]));
  const mode = grouping.by;
  const groups = new Map<string, CanonicalIssueId[]>();
  for (const issue of issues) {
    const value = mode === "fixStrategy" ? (issue.fixStrategy ?? null) : issue[mode];
    const key = canonicalStringify([mode, value]);
    const group = groups.get(key);
    if (group !== undefined) group.push(issue.id);
    else groups.set(key, [issue.id]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([, issueIds]) => groupFromIssueIds(mode, issueIds));
}

function intersectionSize<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): number {
  let count = 0;
  for (const value of left) if (right.has(value)) count += 1;
  return count;
}

function jaccard<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): number {
  if (left.size === 0 || right.size === 0) return 0;
  const intersection = intersectionSize(left, right);
  return intersection / (left.size + right.size - intersection);
}

function identityNamespace(issue: CanonicalIssue): string | undefined {
  if (issue.issueId === undefined) return undefined;
  const separator = issue.issueId.indexOf(":");
  return separator > 0 ? issue.issueId.slice(0, separator) : undefined;
}

interface ClusterFeatures {
  readonly checkers: ReadonlySet<string>;
  readonly rules: ReadonlySet<string>;
  readonly fixStrategies: ReadonlySet<string>;
  readonly identityNamespaces: ReadonlySet<string>;
  readonly severities: ReadonlySet<Severity>;
  readonly files: ReadonlySet<string>;
  readonly occurrencesByFile: ReadonlyMap<string, number>;
  readonly occurrenceCount: number;
}

interface Cluster {
  readonly issues: readonly CanonicalIssue[];
  readonly signature: string;
  readonly features: ClusterFeatures;
  readonly version: number;
  active: boolean;
}

interface MergeCandidate {
  readonly leftIndex: number;
  readonly rightIndex: number;
  readonly leftVersion: number;
  readonly rightVersion: number;
  readonly score: number;
  readonly key: string;
}

function clusterFeatures(issues: readonly CanonicalIssue[]): ClusterFeatures {
  const checkers = new Set<string>();
  const rules = new Set<string>();
  const fixStrategies = new Set<string>();
  const identityNamespaces = new Set<string>();
  const severities = new Set<Severity>();
  const files = new Set<string>();
  const occurrencesByFile = new Map<string, number>();
  let occurrenceCount = 0;

  for (const issue of issues) {
    checkers.add(issue.checker);
    rules.add(issue.rule);
    if (issue.fixStrategy !== undefined) fixStrategies.add(issue.fixStrategy);
    const namespace = identityNamespace(issue);
    if (namespace !== undefined) identityNamespaces.add(namespace);
    severities.add(issue.severity);
    occurrenceCount += issue.occurrences.length;
    for (const occurrence of issue.occurrences) {
      files.add(occurrence.file);
      occurrencesByFile.set(occurrence.file, (occurrencesByFile.get(occurrence.file) ?? 0) + 1);
    }
  }
  return {
    checkers,
    rules,
    fixStrategies,
    identityNamespaces,
    severities,
    files,
    occurrencesByFile,
    occurrenceCount,
  };
}

function createCluster(issues: readonly CanonicalIssue[]): Cluster {
  const sortedIssues = [...issues].sort((left, right) => compareStrings(left.id, right.id));
  const issueIds = sortedIssues.map((issue) => issue.id);
  return {
    issues: sortedIssues,
    signature: canonicalStringify(issueIds),
    features: clusterFeatures(sortedIssues),
    version: 0,
    active: true,
  };
}

function volumeSimilarity(left: number, right: number): number {
  const maximum = Math.max(left, right);
  return maximum === 0 ? 0 : Math.min(left, right) / maximum;
}

function distributionSimilarity(
  left: ReadonlyMap<string, number>,
  right: ReadonlyMap<string, number>,
): number {
  let dotProduct = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (const count of left.values()) leftMagnitude += count * count;
  for (const count of right.values()) rightMagnitude += count * count;
  if (leftMagnitude === 0 || rightMagnitude === 0) return 0;
  for (const [file, count] of left) dotProduct += count * (right.get(file) ?? 0);
  return dotProduct / Math.sqrt(leftMagnitude * rightMagnitude);
}

function scoreClusters(left: Cluster, right: Cluster): number | null {
  const a = left.features;
  const b = right.features;
  if (a.severities.size !== 1 || b.severities.size !== 1) return null;
  if (intersectionSize(a.severities, b.severities) === 0) return null;

  const components = {
    checker: intersectionSize(a.checkers, b.checkers) > 0,
    identityNamespace: intersectionSize(a.identityNamespaces, b.identityNamespaces) > 0,
    rule: intersectionSize(a.rules, b.rules) > 0,
    fixStrategy: intersectionSize(a.fixStrategies, b.fixStrategies) > 0,
    fileOverlap: jaccard(a.files, b.files),
    occurrenceVolume: volumeSimilarity(a.occurrenceCount, b.occurrenceCount),
    occurrenceDistribution: distributionSimilarity(a.occurrencesByFile, b.occurrencesByFile),
  };
  const score = Math.round(
    (components.checker ? AUTO_GROUP_WEIGHTS.checker : 0) +
      (components.identityNamespace ? AUTO_GROUP_WEIGHTS.identityNamespace : 0) +
      (components.rule ? AUTO_GROUP_WEIGHTS.rule : 0) +
      (components.fixStrategy ? AUTO_GROUP_WEIGHTS.fixStrategy : 0) +
      components.fileOverlap * AUTO_GROUP_WEIGHTS.fileOverlap +
      components.occurrenceVolume * AUTO_GROUP_WEIGHTS.occurrenceVolume +
      components.occurrenceDistribution * AUTO_GROUP_WEIGHTS.occurrenceDistribution,
  );
  return score >= AUTO_GROUP_THRESHOLD ? score : null;
}

function compareCandidates(left: MergeCandidate, right: MergeCandidate): number {
  if (left.score !== right.score) return right.score - left.score;
  return compareStrings(left.key, right.key);
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`Index ${index} is out of bounds for ${items.length} items.`);
  }
  return item;
}

function pushCandidate(heap: MergeCandidate[], candidate: MergeCandidate): void {
  heap.push(candidate);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    const parentItem = at(heap, parent);
    const currentItem = at(heap, index);
    if (compareCandidates(parentItem, currentItem) <= 0) break;
    heap[parent] = currentItem;
    heap[index] = parentItem;
    index = parent;
  }
}

function popCandidate(heap: MergeCandidate[]): MergeCandidate {
  const first = at(heap, 0);
  const last = heap.pop();
  if (last === undefined) throw new RangeError("Cannot pop from an empty merge heap.");
  if (heap.length === 0) return first;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    const right = left + 1;
    if (left >= heap.length) break;
    const next =
      right < heap.length && compareCandidates(at(heap, right), at(heap, left)) < 0 ? right : left;
    if (compareCandidates(last, at(heap, next)) <= 0) break;
    heap[index] = at(heap, next);
    index = next;
  }
  heap[index] = last;
  return first;
}

function addCandidate(
  heap: MergeCandidate[],
  clusters: readonly Cluster[],
  leftIndex: number,
  rightIndex: number,
): void {
  const left = at(clusters, leftIndex);
  const right = at(clusters, rightIndex);
  const score = scoreClusters(left, right);
  if (score === null) return;
  const signatures = [left.signature, right.signature].sort(compareStrings);
  pushCandidate(heap, {
    leftIndex,
    rightIndex,
    leftVersion: left.version,
    rightVersion: right.version,
    score,
    key: canonicalStringify(signatures),
  });
}

function autoGroups(issues: readonly CanonicalIssue[]): readonly IssueGroup[] {
  const clusters: Cluster[] = issues.map((issue) => createCluster([issue]));
  const candidates: MergeCandidate[] = [];
  for (let left = 0; left < clusters.length; left += 1) {
    for (let right = left + 1; right < clusters.length; right += 1) {
      addCandidate(candidates, clusters, left, right);
    }
  }

  while (candidates.length > 0) {
    const candidate = popCandidate(candidates);
    const left = at(clusters, candidate.leftIndex);
    const right = at(clusters, candidate.rightIndex);
    if (
      !left.active ||
      !right.active ||
      left.version !== candidate.leftVersion ||
      right.version !== candidate.rightVersion
    ) {
      continue;
    }

    left.active = false;
    right.active = false;
    const merged = createCluster([...left.issues, ...right.issues]);
    const mergedIndex = clusters.length;
    clusters.push(merged);
    for (let index = 0; index < clusters.length - 1; index += 1) {
      if (at(clusters, index).active) addCandidate(candidates, clusters, mergedIndex, index);
    }
  }

  return clusters
    .filter((cluster) => cluster.active)
    .sort((left, right) => compareStrings(left.signature, right.signature))
    .map((cluster) =>
      groupFromIssueIds(
        "auto",
        cluster.issues.map((issue) => issue.id),
      ),
    );
}

export function groupIssues(
  issues: readonly CanonicalIssue[],
  grouping: GroupingConfig,
): readonly IssueGroup[] {
  const canonical = aggregateIssues(issues);
  if (grouping === "auto") return autoGroups(canonical);
  if (grouping === "none") return explicitGroups(canonical, grouping);
  if (isRecord(grouping) && isExplicitGroupingMode(grouping["by"])) {
    if (Object.keys(grouping).some((key) => key !== "by")) {
      throw new TypeError("Explicit grouping objects may contain only the by field.");
    }
    return explicitGroups(canonical, { by: grouping["by"] });
  }
  assertRecord(grouping, "grouping");
  throw new TypeError('grouping must be "auto", "none", or { by: a supported explicit mode }.');
}
