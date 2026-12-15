import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChekrIndexStore } from "../../../src/core/cache/sqlite-store.ts";
import { resolveTargets } from "../../../src/core/targets/resolve-targets.ts";
import { toAbsolutePath } from "../../../src/types/index.ts";
import { must } from "../../support/must.ts";

const temporaryDirectories: string[] = [];

async function createWorkspace(files: Record<string, string>) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "chekr-targets-"));
  temporaryDirectories.push(cwd);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(cwd, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content);
  }

  return cwd;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("resolveTargets full selection", () => {
  it("applies root-relative globs and gitignore, then freezes sorted hashed snapshots", async () => {
    const cwd = await createWorkspace({
      "src/keep.js": "export const keep = true;\n",
      "src/nested/keep.ts": "export const typed = true;\n",
      "src/nested/skip.js": "skip\n",
      "src/nested/ignored/hidden.js": "hidden\n",
      "src/drop.js": "drop\n",
      "src/ignored.js": "ignored\n",
      "src/readme.md": "readme\n",
      "src/.gitignore": "ignored.js\nnested/ignored/\n",
      "outside.js": "outside\n",
    });

    const store = await ChekrIndexStore.open(toAbsolutePath(cwd));
    const options = { cwd: toAbsolutePath(cwd), store };
    const targetDefinitions = {
      source: {
        root: "src",
        include: ["**/*.{js,ts}" as never],
        exclude: ["**/skip.js" as never, "drop.js" as never],
        gitignore: true,
      },
    };

    const result = await resolveTargets(targetDefinitions, { source: "full" }, options);

    expect(result["source"]?.map((file) => file.path)).toEqual(["keep.js", "nested/keep.ts"]);
    expect(result["source"]?.map((file) => file.status)).toEqual(["present", "present"]);
    expect(result["source"]?.map((file) => file.changed)).toEqual([true, true]);

    const second = await resolveTargets(targetDefinitions, { source: "full" }, options);
    expect(second["source"]?.map((file) => file.changed)).toEqual([false, false]);
    await store.close();
    expect(result["source"]?.[0]?.text).toBe("export const keep = true;\n");
    expect(result["source"]?.[0]?.contentHash).toBe(
      createHash("sha256").update("export const keep = true;\n").digest("hex"),
    );
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(must(result["source"], "resolved source"))).toBe(true);
    expect(Object.isFrozen(must(result["source"]?.[0], "first source file"))).toBe(true);
  });

  it("defaults to all files under the target root and skips Git internals", async () => {
    const cwd = await createWorkspace({
      "visible.txt": "visible\n",
      ".git/config": "git internals\n",
    });

    const result = await resolveTargets(
      { source: {} },
      { source: "full" },
      {
        cwd: toAbsolutePath(cwd),
      },
    );

    expect(result["source"]?.map((file) => file.path)).toEqual(["visible.txt"]);
  });

  it("supports a custom root-relative gitignore file", async () => {
    const cwd = await createWorkspace({
      "source/code.js": "code\n",
      "source/notes.md": "notes\n",
      "source/custom.ignore": "*.md\n",
    });

    const result = await resolveTargets(
      { source: { root: "source", gitignore: "custom.ignore" } },
      { source: "full" },
      { cwd: toAbsolutePath(cwd) },
    );

    expect(result["source"]?.map((file) => file.path)).toEqual(["code.js", "custom.ignore"]);
  });

  it("shares immutable snapshots and reads overlapping targets only once", async () => {
    const cwd = await createWorkspace({ "shared.js": "original\n" });
    const onProgress = vi.fn((update: { completed: number }) => {
      if (update.completed === 1) writeFileSync(path.join(cwd, "shared.js"), "later\n");
    });

    const result = await resolveTargets(
      {
        first: { include: ["*.js" as never] },
        second: { include: ["*.js" as never] },
      },
      { first: "full", second: "full" },
      { cwd: toAbsolutePath(cwd), onProgress },
    );

    expect(result["first"]?.[0]).toBe(result["second"]?.[0]);
    expect(result["first"]?.[0]?.text).toBe("original\n");
    expect(onProgress.mock.calls.map(([update]) => update)).toEqual([
      { phase: "resolve", completed: 1, total: 2 },
      { phase: "resolve", completed: 2, total: 2 },
    ]);
  });

  it("rejects unknown target names", async () => {
    const cwd = await createWorkspace({});

    await expect(
      resolveTargets({}, { missing: "full" }, { cwd: toAbsolutePath(cwd) }),
    ).rejects.toThrow("Unknown target: missing");
  });
});

describe("resolveTargets cancellation", () => {
  it("stops before reading when the signal is already aborted", async () => {
    const cwd = await createWorkspace({ "file.js": "content\n" });
    const controller = new AbortController();
    controller.abort();
    const onProgress = vi.fn();

    await expect(
      resolveTargets(
        { source: {} },
        { source: "full" },
        { cwd: toAbsolutePath(cwd), signal: controller.signal, onProgress },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("stops between targets when progress handling aborts the signal", async () => {
    const cwd = await createWorkspace({ "file.js": "content\n" });
    const controller = new AbortController();
    const onProgress = vi.fn(() => controller.abort());

    await expect(
      resolveTargets(
        { first: {}, second: {} },
        { first: "full", second: "full" },
        { cwd: toAbsolutePath(cwd), signal: controller.signal, onProgress },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(onProgress).toHaveBeenCalledTimes(1);
  });
});
