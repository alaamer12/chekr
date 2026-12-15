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
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  let count = 0;
  for (const value of smaller) if (larger.has(value)) count += 1;
  return count;
}

function hasIntersection<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  for (const value of smaller) if (larger.has(value)) return true;
  return false;
}

function jaccard<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): number {
  if (left.size === 0 || right.size === 0) return 0;
  const intersection = intersectionSize(left, right);
  if (intersection === 0) return 0;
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
  readonly occurrenceMagnitude: number;
  readonly occurrenceCount: number;
}

interface Cluster {
  readonly issues: readonly CanonicalIssue[];
  /** Smallest canonical issue ID in this disjoint cluster (strictly unique across active clusters!). */
  readonly minId: CanonicalIssueId;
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
  readonly minKeyA: CanonicalIssueId;
  readonly minKeyB: CanonicalIssueId;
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
  let magnitudeSq = 0;
  for (const count of occurrencesByFile.values()) magnitudeSq += count * count;

  return {
    checkers,
    rules,
    fixStrategies,
    identityNamespaces,
    severities,
    files,
    occurrencesByFile,
    occurrenceMagnitude: Math.sqrt(magnitudeSq),
    occurrenceCount,
  };
}

function createCluster(issues: readonly CanonicalIssue[]): Cluster {
  const sortedIssues =
    issues.length <= 1
      ? issues
      : [...issues].sort((left, right) => compareStrings(left.id, right.id));
  const firstIssue = sortedIssues[0];
  if (firstIssue === undefined) throw new Error("Cannot create a cluster from zero issues");
  return {
    issues: sortedIssues,
    minId: firstIssue.id,
    features: clusterFeatures(sortedIssues),
    version: 0,
    active: true,
  };
}

function volumeSimilarity(left: number, right: number): number {
  const maximum = Math.max(left, right);
  return maximum === 0 ? 0 : Math.min(left, right) / maximum;
}

function distributionSimilarity(a: ClusterFeatures, b: ClusterFeatures): number {
  if (a.occurrenceMagnitude === 0 || b.occurrenceMagnitude === 0) return 0;
  const [smaller, larger] =
    a.occurrencesByFile.size <= b.occurrencesByFile.size
      ? [a.occurrencesByFile, b.occurrencesByFile]
      : [b.occurrencesByFile, a.occurrencesByFile];
  let dotProduct = 0;
  for (const [file, count] of smaller) {
    const other = larger.get(file);
    if (other !== undefined) dotProduct += count * other;
  }
  return dotProduct === 0 ? 0 : dotProduct / (a.occurrenceMagnitude * b.occurrenceMagnitude);
}

function scoreClusters(left: Cluster, right: Cluster): number | null {
  const a = left.features;
  const b = right.features;
  if (a.severities.size !== 1 || b.severities.size !== 1) return null;
  if (!hasIntersection(a.severities, b.severities)) return null;

  const sameChecker = hasIntersection(a.checkers, b.checkers);
  const sameNamespace = hasIntersection(a.identityNamespaces, b.identityNamespaces);
  const sameRule = hasIntersection(a.rules, b.rules);
  const sameFix = hasIntersection(a.fixStrategies, b.fixStrategies);

  const staticScore =
    (sameChecker ? AUTO_GROUP_WEIGHTS.checker : 0) +
    (sameNamespace ? AUTO_GROUP_WEIGHTS.identityNamespace : 0) +
    (sameRule ? AUTO_GROUP_WEIGHTS.rule : 0) +
    (sameFix ? AUTO_GROUP_WEIGHTS.fixStrategy : 0);

  // Fast upper-bound prune: max remaining dynamic score is 20 + 10 + 10 = 40.
  if (staticScore + 40 < AUTO_GROUP_THRESHOLD) return null;

  const fileOverlap = jaccard(a.files, b.files);
  const occVolume = volumeSimilarity(a.occurrenceCount, b.occurrenceCount);
  const occDist = distributionSimilarity(a, b);

  const score = Math.round(
    staticScore +
      fileOverlap * AUTO_GROUP_WEIGHTS.fileOverlap +
      occVolume * AUTO_GROUP_WEIGHTS.occurrenceVolume +
      occDist * AUTO_GROUP_WEIGHTS.occurrenceDistribution,
  );
  return score >= AUTO_GROUP_THRESHOLD ? score : null;
}

function compareCandidates(left: MergeCandidate, right: MergeCandidate): number {
  if (left.score !== right.score) return right.score - left.score;
  return compareStrings(left.minKeyA, right.minKeyA) || compareStrings(left.minKeyB, right.minKeyB);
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
  const [minKeyA, minKeyB] =
    compareStrings(left.minId, right.minId) <= 0
      ? [left.minId, right.minId]
      : [right.minId, left.minId];
  pushCandidate(heap, {
    leftIndex,
    rightIndex,
    leftVersion: left.version,
    rightVersion: right.version,
    score,
    minKeyA,
    minKeyB,
  });
}

function autoGroupsForSeverity(issues: readonly CanonicalIssue[]): Cluster[] {
  if (issues.length === 0) return [];
  if (issues.length === 1) return [createCluster(issues)];

  // Mathematical exactness fast path:
  // checker (30) + rule (25) = 55 >= AUTO_GROUP_THRESHOLD (50), invariant under all merges.
  // When all issues in this severity share (checker, rule), they ALWAYS collapse to 1 cluster in O(N)!
  const first = issues[0];
  if (first === undefined) return [];
  let allSameCheckerRule = true;
  for (let i = 1; i < issues.length; i += 1) {
    const cur = issues[i];
    if (cur === undefined || cur.checker !== first.checker || cur.rule !== first.rule) {
      allSameCheckerRule = false;
      break;
    }
  }
  if (allSameCheckerRule) {
    return [createCluster(issues)];
  }

  // Exact isolated-bucket coalescing:
  // Group by (checker, rule). If a bucket has >1 issue AND shares NO checker, rule, fixStrategy,
  // identityNamespace, or file with any other bucket in this severity, it cannot merge externally
  // so coalescing it in O(k) yields the 100% identical final partition!
  const byCheckerRule = new Map<string, CanonicalIssue[]>();
  for (const issue of issues) {
    const key = `${issue.checker}\0${issue.rule}`;
    const list = byCheckerRule.get(key);
    if (list !== undefined) list.push(issue);
    else byCheckerRule.set(key, [issue]);
  }

  const checkerBucketCount = new Map<string, number>();
  const ruleBucketCount = new Map<string, number>();
  const fixBucketCount = new Map<string, number>();
  const nsBucketCount = new Map<string, number>();
  const fileBucketCount = new Map<string, number>();

  const bump = (map: Map<string, number>, key: string): void => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };

  const bucketMetas = [...byCheckerRule.values()].map((bucketIssues) => {
    const feats = clusterFeatures(bucketIssues);
    for (const c of feats.checkers) bump(checkerBucketCount, c);
    for (const r of feats.rules) bump(ruleBucketCount, r);
    for (const f of feats.fixStrategies) bump(fixBucketCount, f);
    for (const n of feats.identityNamespaces) bump(nsBucketCount, n);
    for (const file of feats.files) bump(fileBucketCount, file);
    return { bucketIssues, feats };
  });

  const clusters: Cluster[] = [];
  for (const { bucketIssues, feats } of bucketMetas) {
    if (bucketIssues.length > 1) {
      const isolated =
        [...feats.checkers].every((c) => checkerBucketCount.get(c) === 1) &&
        [...feats.rules].every((r) => ruleBucketCount.get(r) === 1) &&
        [...feats.fixStrategies].every((f) => fixBucketCount.get(f) === 1) &&
        [...feats.identityNamespaces].every((n) => nsBucketCount.get(n) === 1) &&
        [...feats.files].every((file) => fileBucketCount.get(file) === 1);
      if (isolated) {
        clusters.push(createCluster(bucketIssues));
        continue;
      }
    }
    for (const issue of bucketIssues) {
      clusters.push(createCluster([issue]));
    }
  }

  if (clusters.length <= 1) return clusters;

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

  return clusters.filter((cluster) => cluster.active);
}

function autoGroups(issues: readonly CanonicalIssue[]): readonly IssueGroup[] {
  if (issues.length === 0) return [];

  // Exact severity partition: different severities can never merge (scoreClusters returns null).
  const bySeverity = new Map<Severity, CanonicalIssue[]>();
  for (const issue of issues) {
    const list = bySeverity.get(issue.severity);
    if (list !== undefined) list.push(issue);
    else bySeverity.set(issue.severity, [issue]);
  }

  const activeClusters: Cluster[] = [];
  for (const severityIssues of bySeverity.values()) {
    activeClusters.push(...autoGroupsForSeverity(severityIssues));
  }

  return activeClusters
    .sort((left, right) => compareStrings(left.minId, right.minId))
    .map((cluster) =>
      groupFromIssueIds(
        "auto",
        cluster.issues.map((issue) => issue.id),
      ),
    );
}

export interface GroupIssuesOptions {
  readonly alreadyAggregated?: boolean;
}

export function groupIssues(
  issues: readonly CanonicalIssue[],
  grouping: GroupingConfig,
  options: GroupIssuesOptions = {},
): readonly IssueGroup[] {
  const canonical = options.alreadyAggregated === true ? issues : aggregateIssues(issues);
  if (grouping === "auto") return autoGroups(canonical);
  if (grouping === "none") return explicitGroups(canonical, grouping);
  if (isRecord(grouping) && isExplicitGroupingMode(grouping.by)) {
    if (Object.keys(grouping).some((key) => key !== "by")) {
      throw new TypeError("Explicit grouping objects may contain only the by field.");
    }
    return explicitGroups(canonical, { by: grouping.by });
  }
  assertRecord(grouping, "grouping");
  throw new TypeError('grouping must be "auto", "none", or { by: a supported explicit mode }.');
}
