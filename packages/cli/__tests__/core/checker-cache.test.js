import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCheckerCache } from "../../src/core/cache/checker-cache.js";

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "chekr-cache-"));
  temporaryDirectories.push(directory);
  return directory;
}

function cacheOptions(cwd, overrides = {}) {
  return {
    cwd,
    checkerName: "checker",
    checkerSourceHash: "source",
    params: { mode: "strict" },
    targetName: "source",
    targetFingerprint: "a.js:hash",
    version: "1.0.0",
    ...overrides,
  };
}

describe("checker cache", () => {
  it("persists values within a namespace", async () => {
    const cwd = await temporaryDirectory();
    const cache = createCheckerCache(cacheOptions(cwd));

    await cache.set("result", { issues: [{ issueId: "one" }] });

    expect(await cache.get("result")).toEqual({ issues: [{ issueId: "one" }] });
  });

  it("isolates namespaces by checker inputs", async () => {
    const cwd = await temporaryDirectory();
    const first = createCheckerCache(cacheOptions(cwd));
    const second = createCheckerCache(cacheOptions(cwd, { params: { mode: "loose" } }));

    await first.set("result", "first");

    expect(await second.get("result")).toBeUndefined();
  });

  it("returns undefined for missing or invalid entries", async () => {
    const cwd = await temporaryDirectory();
    const cache = createCheckerCache(cacheOptions(cwd));

    expect(await cache.get("missing")).toBeUndefined();
  });
});
