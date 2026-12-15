// @ts-nocheck - integration test drives the untyped user-land checker fixture and asserts on loosely-shaped runtime payloads.
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import checker from "../../__fixtures__/duplication/index.ts";
import { loadConfig, resolveRunConfig } from "../../src/core/config/index.ts";
import { run } from "../../src/core/engine.ts";
import { executeCheckers } from "../../src/core/execute.ts";
import { resolveTargets } from "../../src/core/targets/resolve-targets.ts";
import { aggregateIssues } from "../../src/model/index.ts";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const fixtureDirectory = resolve(testDirectory, "../../__fixtures__/duplication");
const exampleDirectory = resolve(testDirectory, "../../examples/duplication");
const temporaryDirectories = [];

const sourceFiles = {
  "src/a.js": `export function first(items) {
  // A brace in a comment must be ignored: }
  let total = 0;
  let count = 0;
  count += 1;
  for (const item of items) {
    total += item.price;
  }
  return total;
}
`,
  "src/b.js": `export function second(lines) {
  let amount = 0;
  let count = 0;
  count += 1;
  for (const line of lines) {
    amount += line.price;
  }
  return amount;
}
`,
  "src/c.js": `export const third = (products) => {
  let result = 0;
  let count = 0;
  count += 1;
  for (const product of products) {
    result += product.price;
  }
  return result;
};
`,
};

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project(files = sourceFiles) {
  const cwd = await mkdtemp(join(tmpdir(), "chekr-duplication-"));
  temporaryDirectories.push(cwd);
  await mkdir(join(cwd, "src"), { recursive: true });
  for (const [path, source] of Object.entries(files)) {
    await writeFile(join(cwd, path), source);
  }
  return cwd;
}

function snapshot(path, text, status = "present") {
  const readable = status === "present" && text !== null;
  return Object.freeze({
    path,
    text: readable ? text : null,
    status,
    changed: false,
    contentHash: readable ? createHash("sha256").update(text).digest("hex") : null,
  });
}

function recordingCache() {
  const values = new Map();
  const reads = [];
  const writes = [];
  return {
    values,
    reads,
    writes,
    async get(key) {
      reads.push(key);
      return values.get(key);
    },
    async set(key, value) {
      writes.push(key);
      values.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
}

function directInput(files, cache, overrides = {}) {
  return {
    cwd: process.cwd(),
    files,
    params: {},
    signal: new AbortController().signal,
    progress() {},
    cache,
    ...overrides,
  };
}

async function analyze(files, config = {}) {
  const cache = recordingCache();
  const prepared = await checker.prepare(directInput(files, cache, { params: { config } }));
  try {
    return await checker.run(directInput(files, cache, { prepared }));
  } finally {
    await checker.dispose(prepared);
  }
}

async function executeProject(cwd, params = {}) {
  const targets = await resolveTargets(
    { source: { root: ".", include: ["src/**/*.js"], exclude: [], gitignore: false } },
    { source: "full" },
    { cwd },
  );
  const resolved = await resolveRunConfig(
    {
      targets: { source: { root: ".", include: ["src/**/*.js"], exclude: [], gitignore: false } },
      checkers: {
        "function-duplication": { module: fixtureDirectory, target: "source", params },
      },
    },
    { cwd },
  );
  const executed = await executeCheckers({
    executionUnits: resolved.executionUnits,
    targets,
    cwd,
    failFast: false,
    concurrency: resolved.concurrency,
    signal: new AbortController().signal,
    onProgress() {},
    version: "test",
  });
  return { executed, issues: aggregateIssues(executed.issues), files: targets.source };
}

function duplicateBody(property = "price", literal = "usd") {
  return `export function calculate(items) {
  let total = 0;
  let count = 0;
  count += 1;
  for (const item of items) {
    total += item.${property};
  }
  return total + "${literal}";
}
`;
}

describe("duplication checker integration", () => {
  it("loads sibling helpers and emits one deterministic issue per unordered pair", async () => {
    const cwd = await project();
    const first = await executeProject(cwd);
    const second = await executeProject(cwd);

    expect(first.executed.errors).toEqual([]);
    expect(first.executed.diagnostics).toEqual([]);
    expect(first.issues).toHaveLength(3);
    expect(new Set(first.issues.map((issue) => issue.issueId)).size).toBe(3);

    const pairs = new Map();
    for (const issue of first.issues) {
      expect(issue.rule).toBe("duplicate-function-body");
      expect(issue.fixStrategy).toBe("extract-shared-function");
      expect(issue.suppressWhen).toBe("any-occurrence");
      expect(issue.metadata).toMatchObject({ similarity: 1, kind: "whole-and-subblock" });
      expect(issue.metadata.score).toBeGreaterThan(0.85);
      expect(issue.metadata.score).toBeLessThan(1);
      expect(issue.occurrences).toHaveLength(2);
      expect(issue.occurrences.map((occurrence) => occurrence.role).sort()).toEqual([
        "duplicate",
        "original",
      ]);
      for (const occurrence of issue.occurrences) {
        expect(occurrence.functionName).toBeTruthy();
        expect(occurrence.endLine).toBeGreaterThanOrEqual(occurrence.line);
        expect(occurrence.column).toBeGreaterThan(0);
      }
      const files = issue.occurrences.map((occurrence) => occurrence.file).sort();
      pairs.set(files.join("|"), issue);
    }

    expect([...pairs.keys()].sort()).toEqual([
      "src/a.js|src/b.js",
      "src/a.js|src/c.js",
      "src/b.js|src/c.js",
    ]);
    expect(
      pairs
        .get("src/a.js|src/c.js")
        .occurrences.map((entry) => entry.metadata.kind)
        .sort(),
    ).toEqual(["arrow", "named"]);
    expect(JSON.stringify(second.issues)).toBe(JSON.stringify(first.issues));

    const cache = recordingCache();
    const forwardPrepared = await checker.prepare(directInput(first.files, cache));
    const forward = await checker.run(
      directInput(first.files, cache, { prepared: forwardPrepared }),
    );
    await checker.dispose(forwardPrepared);
    const reversePrepared = await checker.prepare(directInput([...first.files].reverse(), cache));
    const reverse = await checker.run(
      directInput([...first.files].reverse(), cache, { prepared: reversePrepared }),
    );
    await checker.dispose(reversePrepared);
    expect(reverse.issues).toEqual(forward.issues);
  });

  it("reports fuzzy non-identical statements after local and literal normalization", async () => {
    const result = await analyze([
      snapshot("src/a.js", duplicateBody("price", "usd")),
      snapshot("src/b.js", duplicateBody("cost", "eur")),
    ]);

    expect(result.diagnostics).toEqual([]);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].metadata.score).toBeGreaterThan(0.85);
    expect(result.issues[0].metadata.score).toBeLessThan(1);
    expect(result.issues[0].metadata.similarity).toBeLessThan(1);
    expect(result.issues[0].metadata.subBlock.length).toBe(6);
  });

  it("reports a contiguous sub-block even when whole-function similarity is below its gate", async () => {
    const shared = [
      "const input = normalize(items);",
      "const first = transform(input);",
      "const second = validate(first);",
      "const third = persist(second);",
      "const fourth = notify(third);",
    ];
    const unique = (character) => `const audit = ${character.repeat(240)};`;
    const source = (last) =>
      `export function process(items) {\n${[...shared, last].map((line) => `  ${line}`).join("\n")}\n}\n`;
    const result = await analyze([
      snapshot("src/a.js", source(unique("a"))),
      snapshot("src/b.js", source(unique("b"))),
    ]);

    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].metadata).toMatchObject({
      kind: "subblock",
      subBlock: { length: 5, startStmtA: 0, endStmtA: 4, startStmtB: 0, endStmtB: 4 },
    });
    expect(result.issues[0].metadata.wholeSimilarity).toBeLessThan(0.7);
    expect(result.issues[0].metadata.score).toBeCloseTo(Math.sqrt(5 / 6), 5);
  });

  it("suppresses different thin wrappers but still reports wrappers with the same call signature", async () => {
    const wrapper = (name, procedure) => `export function ${name}(fundId) {
  const utils = trpc.useUtils();
  return trpc.funds.${procedure}.useQuery({ fundId }, { staleTime: 1000 });
}
`;
    const result = await analyze(
      [
        snapshot("src/a.ts", wrapper("useSummary", "summary")),
        snapshot("src/b.ts", wrapper("useDetails", "details")),
        snapshot("src/c.ts", wrapper("useSummaryCopy", "summary")),
      ],
      { include: { minBodyStmts: 2 } },
    );

    expect(result.issues).toHaveLength(1);
    expect(result.issues[0].occurrences.map((entry) => entry.functionName).sort()).toEqual([
      "useSummary",
      "useSummaryCopy",
    ]);
    expect(result.stats).toMatchObject({ pairsCompared: 3, pairsSkippedByWrapper: 2 });
  });

  it("uses regex extraction and statement segmentation with a diagnostic when Babel cannot parse", async () => {
    const fallbackSource = `@sealed
export function fallback(items) {
  let total = 0;
  let count = 0;
  count += 1;
  for (const item of items) {
    total += item.price;
  }
  return total;
}
`;
    const result = await analyze([
      snapshot("src/a.js", fallbackSource),
      snapshot("src/b.js", fallbackSource),
    ]);

    expect(result.issues).toHaveLength(1);
    expect(result.stats).toMatchObject({ parserFallbacks: 2, functionsFound: 2 });
    expect(result.diagnostics).toHaveLength(2);
    for (const diagnostic of result.diagnostics) {
      expect(diagnostic).toMatchObject({
        code: "parser-fallback",
        metadata: { parser: "babel", fallback: "state-machine" },
      });
      expect(diagnostic.file).toMatch(/^src\/[ab]\.js$/);
    }
  });

  it("caps findings deterministically and reports the truncation", async () => {
    const files = Object.entries(sourceFiles).map(([path, text]) => snapshot(path, text));
    files.push(snapshot("src/d.js", sourceFiles["src/a.js"]));
    const result = await analyze(files, { report: { maxFindings: 2 } });

    expect(result.issues).toHaveLength(2);
    expect(new Set(result.issues.map((issue) => issue.issueId)).size).toBe(2);
    expect(result.stats).toMatchObject({
      findingsBeforeCap: 6,
      findingsTruncated: 4,
      duplicatePairs: 2,
    });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "findings-truncated",
        metadata: { findingsBeforeCap: 6, maxFindings: 2, findingsTruncated: 4 },
      }),
    ]);
  });

  it("keeps same-file pairs and gives them pair-scoped identities", async () => {
    const source = `${sourceFiles["src/a.js"]}\n${sourceFiles["src/b.js"]}`;
    const first = await analyze([snapshot("src/same.js", source)]);
    const second = await analyze([snapshot("src/same.js", `\n${source}`)]);

    expect(first.issues).toHaveLength(1);
    expect(first.stats).toMatchObject({ sameFilePairs: 1, crossFilePairs: 0 });
    expect(first.issues[0].occurrences.every((entry) => entry.file === "src/same.js")).toBe(true);
    expect(first.issues[0].issueId).toMatch(/^duplicate-function:[a-f0-9]{24}$/);
    expect(second.issues[0].issueId).not.toBe(first.issues[0].issueId);
  });

  it("applies typed inline suppression to either occurrence of a relational issue", async () => {
    const cwd = await project({
      "src/a.js": sourceFiles["src/a.js"],
      "src/b.js": sourceFiles["src/b.js"].replace(
        "{\n",
        "{ // @chekr-ignore function-duplication\n",
      ),
    });
    const { executed, issues } = await executeProject(cwd);

    expect(executed.errors).toEqual([]);
    expect(issues).toEqual([]);
    expect(executed.suppressedIssues).toHaveLength(1);
    expect(executed.suppressedOccurrences).toHaveLength(1);
    expect(executed.suppressedIssues[0].suppressWhen).toBe("any-occurrence");
  });

  it("reuses unchanged-file cache entries, invalidates changed content, and disposes state", async () => {
    const files = Object.entries(sourceFiles).map(([path, text]) => snapshot(path, text));
    const cache = recordingCache();
    const input = directInput(files, cache);

    const firstPrepared = await checker.prepare(input);
    const first = await checker.run(directInput(files, cache, { prepared: firstPrepared }));
    expect(first.stats).toMatchObject({
      filesIndexed: 3,
      filesSkipped: 0,
      cacheHits: 0,
      functionsFound: 3,
      pairsCompared: 3,
      duplicatePairs: 3,
    });
    expect(cache.writes).toHaveLength(3);
    expect(cache.writes.every((key) => key.startsWith("function-analysis:v2:"))).toBe(true);
    expect(cache.writes.every((key) => !key.includes("chekr") && !key.includes("target"))).toBe(
      true,
    );

    await checker.dispose(firstPrepared);
    expect(firstPrepared).toMatchObject({
      functions: [],
      diagnostics: [],
      filesIndexed: 0,
      filesSkipped: 0,
      cacheHits: 0,
      parserFallbacks: 0,
      disposed: true,
    });

    const secondPrepared = await checker.prepare(input);
    const second = await checker.run(directInput(files, cache, { prepared: secondPrepared }));
    expect(second.stats).toMatchObject({ filesIndexed: 3, cacheHits: 3, pairsCompared: 3 });
    expect(second.issues).toEqual(first.issues);
    expect(cache.writes).toHaveLength(3);
    await checker.dispose(secondPrepared);

    const changedFiles = [
      ...files.slice(0, 2),
      snapshot("src/c.js", "export function changed() { return 42; }\n"),
    ];
    const changedPrepared = await checker.prepare(directInput(changedFiles, cache));
    const changed = await checker.run(
      directInput(changedFiles, cache, { prepared: changedPrepared }),
    );
    expect(changed.stats).toMatchObject({
      filesIndexed: 3,
      cacheHits: 2,
      functionsFound: 2,
      pairsCompared: 1,
      duplicatePairs: 1,
    });
    expect(cache.writes).toHaveLength(4);
    await checker.dispose(changedPrepared);
  });

  it("returns diagnostics for deleted, unreadable, and generated snapshots", async () => {
    const files = [
      snapshot("src/a.js", sourceFiles["src/a.js"]),
      snapshot("src/b.js", sourceFiles["src/b.js"]),
      snapshot("src/deleted.js", null, "deleted"),
      snapshot("src/unreadable.js", null, "unreadable"),
      snapshot("src/generated.js", `// @generated\n${sourceFiles["src/a.js"]}`),
    ];
    const result = await analyze(files);

    expect(result.issues).toHaveLength(1);
    expect(result.diagnostics).toEqual([
      {
        code: "file-deleted",
        file: "src/deleted.js",
        message: 'Cannot index deleted file "src/deleted.js".',
        metadata: { status: "deleted" },
      },
      {
        code: "file-unreadable",
        file: "src/unreadable.js",
        message: 'Cannot index unreadable file "src/unreadable.js".',
        metadata: { status: "unreadable" },
      },
    ]);
    expect(result.stats).toMatchObject({
      filesIndexed: 2,
      filesSkipped: 2,
      filesExcluded: 1,
      pairsCompared: 1,
      duplicatePairs: 1,
    });
  });

  it("cooperates with cancellation and reports progress during prepare and comparison", async () => {
    const files = Object.entries(sourceFiles).map(([path, text]) => snapshot(path, text));
    const cache = recordingCache();
    const controller = new AbortController();
    controller.abort(new Error("stop indexing"));
    await expect(
      checker.prepare(directInput(files, cache, { signal: controller.signal })),
    ).rejects.toThrow("stop indexing");

    const progress = [];
    const prepared = await checker.prepare(
      directInput(files, cache, { progress: (update) => progress.push(update) }),
    );
    expect(progress).toEqual([
      { phase: "index", completed: 1, total: 3 },
      { phase: "index", completed: 2, total: 3 },
      { phase: "index", completed: 3, total: 3 },
    ]);
    const runController = new AbortController();
    await expect(
      checker.run(
        directInput(files, cache, {
          prepared,
          signal: runController.signal,
          progress(update) {
            if (update.phase === "compare") runController.abort(new Error("stop comparing"));
          },
        }),
      ),
    ).rejects.toThrow("stop comparing");
    await checker.dispose(prepared);
  });

  it("warns on large estimated pair counts without comparing fingerprint-disjoint functions", async () => {
    const source = Array.from(
      { length: 448 },
      (_, index) => `export function unique${index}() { return ${index}; }`,
    ).join("\n");
    const result = await analyze([snapshot("src/large.js", source)], {
      include: { minBodyStmts: 1 },
    });

    expect(result.issues).toEqual([]);
    expect(result.stats).toMatchObject({
      functionsFound: 448,
      estimatedPairs: 100_128,
      pairsCompared: 0,
      pairCountWarning: true,
      pairLimitAborted: false,
    });
    expect(result.diagnostics).toEqual([expect.objectContaining({ code: "pair-count-warning" })]);
  });

  it("aborts comparison above the pair safety limit with diagnostics and stats", async () => {
    const source = Array.from(
      { length: 3163 },
      (_, index) => `export function unique${index}() { return ${index}; }`,
    ).join("\n");
    const result = await analyze([snapshot("src/huge.js", source)], {
      include: { minBodyStmts: 1 },
    });

    expect(result.issues).toEqual([]);
    expect(result.stats).toMatchObject({
      functionsFound: 3163,
      pairsCompared: 0,
      pairCountWarning: true,
      pairLimitAborted: true,
    });
    expect(result.stats.estimatedPairs).toBeGreaterThan(5_000_000);
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "pair-count-warning",
      "pair-count-limit",
    ]);
  });

  it("loads the minimal example config and its directory checker module", async () => {
    const config = await loadConfig(exampleDirectory);
    const resolved = await resolveRunConfig(config, {
      cwd: exampleDirectory,
      invocation: "review",
    });

    expect(config.targets.source.include).toEqual(["src/**/*.js"]);
    expect(resolved.checkers).toHaveLength(1);
    expect(resolved.checkers[0]).toMatchObject({
      name: "function-duplication",
      module: "../../__fixtures__/duplication",
      target: "source",
      definition: { name: "function-duplication" },
      params: {
        config: expect.objectContaining({
          scope: "codebase",
          report: expect.objectContaining({ threshold: 0.85 }),
        }),
      },
    });
    expect(resolved.grouping).toBe("none");

    const result = await run({ cwd: exampleDirectory, invocation: "review" });
    expect(result.status).toBe("failed");
    expect(result.issues).toHaveLength(3);
    expect(result.summary.occurrences).toBe(6);
    expect(result.errors).toEqual([]);
  });
});
