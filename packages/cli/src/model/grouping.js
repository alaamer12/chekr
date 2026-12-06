import { aggregateIssues } from "./aggregate.js";
import {
  assertRecord,
  canonicalStringify,
  compareStrings,
  deterministicId,
  isRecord,
} from "./internal.js";

// Auto grouping uses integer-weighted signals and a fixed merge threshold.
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
const EXPLICIT_MODES = new Set(["rule", "fixStrategy", "checker", "severity"]);

function groupFromIssueIds(kind, issueIds) {
  const ids = [...issueIds].sort(compareStrings);
  return { id: deterministicId("group", [kind, ids]), kind, issueIds: ids };
}

function explicitGroups(issues, grouping) {
  if (grouping === "none") return issues.map((issue) => groupFromIssueIds("none", [issue.id]));
  const mode = grouping.by;
  const groups = new Map();
  for (const issue of issues) {
    const value = mode === "fixStrategy" ? (issue.fixStrategy ?? null) : issue[mode];
    const key = canonicalStringify([mode, value]);
    const group = groups.get(key);
    if (group) group.push(issue.id);
    else groups.set(key, [issue.id]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([, issueIds]) => groupFromIssueIds(mode, issueIds));
}

function intersectionSize(left, right) {
  let count = 0;
  for (const value of left) if (right.has(value)) count += 1;
  return count;
}

function jaccard(left, right) {
  if (left.size === 0 || right.size === 0) return 0;
  const intersection = intersectionSize(left, right);
  return intersection / (left.size + right.size - intersection);
}

function identityNamespace(issue) {
  // A colon-delimited explicit ID prefix is the identity namespace signal.
  if (issue.issueId === undefined) return undefined;
  const separator = issue.issueId.indexOf(":");
  return separator > 0 ? issue.issueId.slice(0, separator) : undefined;
}

function clusterFeatures(issues) {
  const checkers = new Set();
  const rules = new Set();
  const fixStrategies = new Set();
  const identityNamespaces = new Set();
  const severities = new Set();
  const files = new Set();
  const occurrencesByFile = new Map();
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

function createCluster(issues) {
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

function volumeSimilarity(left, right) {
  const maximum = Math.max(left, right);
  return maximum === 0 ? 0 : Math.min(left, right) / maximum;
}

function distributionSimilarity(left, right) {
  let dotProduct = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (const count of left.values()) leftMagnitude += count * count;
  for (const count of right.values()) rightMagnitude += count * count;
  if (leftMagnitude === 0 || rightMagnitude === 0) return 0;
  for (const [file, count] of left) dotProduct += count * (right.get(file) ?? 0);
  return dotProduct / Math.sqrt(leftMagnitude * rightMagnitude);
}

function scoreClusters(left, right) {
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

function compareCandidates(left, right) {
  if (left.score !== right.score) return right.score - left.score;
  return compareStrings(left.key, right.key);
}

function pushCandidate(heap, candidate) {
  heap.push(candidate);
  let index = heap.length - 1;
  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);
    if (compareCandidates(heap[parent], heap[index]) <= 0) break;
    [heap[parent], heap[index]] = [heap[index], heap[parent]];
    index = parent;
  }
}

function popCandidate(heap) {
  const first = heap[0];
  const last = heap.pop();
  if (heap.length === 0) return first;
  let index = 0;
  while (true) {
    const left = index * 2 + 1;
    const right = left + 1;
    if (left >= heap.length) break;
    const next =
      right < heap.length && compareCandidates(heap[right], heap[left]) < 0 ? right : left;
    if (compareCandidates(last, heap[next]) <= 0) break;
    heap[index] = heap[next];
    index = next;
  }
  heap[index] = last;
  return first;
}

function addCandidate(heap, clusters, leftIndex, rightIndex) {
  const left = clusters[leftIndex];
  const right = clusters[rightIndex];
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

function autoGroups(issues) {
  const clusters = issues.map((issue) => createCluster([issue]));
  const candidates = [];
  for (let left = 0; left < clusters.length; left += 1) {
    for (let right = left + 1; right < clusters.length; right += 1) {
      addCandidate(candidates, clusters, left, right);
    }
  }

  while (candidates.length > 0) {
    const candidate = popCandidate(candidates);
    const left = clusters[candidate.leftIndex];
    const right = clusters[candidate.rightIndex];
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
      if (clusters[index].active) addCandidate(candidates, clusters, mergedIndex, index);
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

export function groupIssues(issues, grouping) {
  const canonical = aggregateIssues(issues);
  if (grouping === "auto") return autoGroups(canonical);
  if (grouping === "none") return explicitGroups(canonical, grouping);
  if (isRecord(grouping) && EXPLICIT_MODES.has(grouping.by)) {
    if (Object.keys(grouping).some((key) => key !== "by")) {
      throw new TypeError("Explicit grouping objects may contain only the by field.");
    }
    return explicitGroups(canonical, grouping);
  }
  assertRecord(grouping, "grouping");
  throw new TypeError('grouping must be "auto", "none", or { by: a supported explicit mode }.');
}
