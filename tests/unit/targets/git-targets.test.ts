import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveTargets } from "../../../src/core/targets/resolve-targets.ts";
import { toAbsolutePath } from "../../../src/types/index.ts";

const temporaryDirectories: string[] = [];

function git(cwd: string, args: string[]) {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`git ${args.join(" ")} failed: ${stderr || error.message}`));
      else resolve(stdout);
    });
  });
}

async function createWorkspace(files: Record<string, string> = {}) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "chekr-git-targets-"));
  temporaryDirectories.push(cwd);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(cwd, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content);
  }

  return cwd;
}

async function createRepository(files: Record<string, string>) {
  const cwd = await createWorkspace(files);
  await git(cwd, ["init", "--quiet"]);
  await git(cwd, ["config", "user.name", "Chekr Tests"]);
  await git(cwd, ["config", "user.email", "chekr-tests@example.invalid"]);
  await git(cwd, ["add", "--all"]);
  await git(cwd, ["commit", "--quiet", "-m", "test fixture"]);
  return cwd;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("resolveTargets Git selection", () => {
  it("combines staged, unstaged, untracked, renamed, and deleted paths correctly", async () => {
    const cwd = await createRepository({
      ".gitignore": "ignored.js\nuntracked-ignored.js\n",
      "both.js": "base\n",
      "deleted.js": "delete me\n",
      "ignored.js": "tracked base\n",
      "modified.js": "base\n",
      "renamed.js": "rename me\n",
      "staged-deleted.js": "delete staged\n",
      "staged.js": "base\n",
    });
    await git(cwd, ["add", "--force", "ignored.js"]);
    await git(cwd, ["commit", "--quiet", "-m", "track ignored file"]);

    await writeFile(path.join(cwd, "staged.js"), "staged\n");
    await git(cwd, ["add", "staged.js"]);
    await writeFile(path.join(cwd, "both.js"), "staged\n");
    await git(cwd, ["add", "both.js"]);
    await writeFile(path.join(cwd, "both.js"), "unstaged after staging\n");
    await writeFile(path.join(cwd, "modified.js"), "unstaged\n");
    await writeFile(path.join(cwd, "ignored.js"), "tracked but ignored\n");
    await rm(path.join(cwd, "deleted.js"));
    await rm(path.join(cwd, "staged-deleted.js"));
    await git(cwd, ["add", "--update", "staged-deleted.js"]);
    await rename(path.join(cwd, "renamed.js"), path.join(cwd, "moved.js"));
    await git(cwd, ["add", "--", "renamed.js", "moved.js"]);
    await writeFile(path.join(cwd, "untracked file.js"), "untracked\n");
    await writeFile(path.join(cwd, "untracked-ignored.js"), "ignored\n");

    const result = await resolveTargets(
      { allChanges: { mode: "changed" }, indexOnly: { mode: "staged" } },
      { allChanges: "changed", indexOnly: "staged" },
      { cwd: toAbsolutePath(cwd) },
    );

    expect(result["allChanges"]?.map((file) => file.path)).toEqual([
      "both.js",
      "deleted.js",
      "ignored.js",
      "modified.js",
      "moved.js",
      "renamed.js",
      "staged-deleted.js",
      "staged.js",
      "untracked file.js",
    ]);
    expect(result["indexOnly"]?.map((file) => file.path)).toEqual([
      "both.js",
      "moved.js",
      "renamed.js",
      "staged-deleted.js",
      "staged.js",
    ]);
    expect(result["allChanges"]?.every((file) => file.changed)).toBe(true);
    expect(result["indexOnly"]?.every((file) => file.changed)).toBe(true);
    expect(result["allChanges"]?.find((file) => file.path === "deleted.js")).toMatchObject({
      status: "deleted",
      text: null,
      contentHash: null,
    });
    expect(result["allChanges"]?.find((file) => file.path === "staged-deleted.js")).toMatchObject({
      status: "deleted",
      text: null,
      contentHash: null,
    });
    expect(result["allChanges"]?.find((file) => file.path === "both.js")?.text).toBe(
      "unstaged after staging\n",
    );
    expect(result["allChanges"]?.find((file) => file.path === "both.js")).toBe(
      result["indexOnly"]?.find((file) => file.path === "both.js"),
    );
  }, 15_000);

  it("limits Git output to the target root and applies include/exclude filters", async () => {
    const cwd = await createRepository({
      "outside.js": "outside base\n",
      "pkg/deleted.js": "delete me\n",
      "pkg/inside.js": "inside base\n",
    });
    await writeFile(path.join(cwd, "outside.js"), "outside changed\n");
    await writeFile(path.join(cwd, "pkg/inside.js"), "inside changed\n");
    await rm(path.join(cwd, "pkg/deleted.js"));
    await writeFile(path.join(cwd, "pkg/new.js"), "new\n");
    await writeFile(path.join(cwd, "outside-new.js"), "outside new\n");

    const result = await resolveTargets(
      {
        package: {
          root: "pkg",
          mode: "changed",
          include: ["*.js" as never],
          exclude: ["inside.js" as never],
        },
      },
      { package: "changed" },
      { cwd: toAbsolutePath(cwd) },
    );

    expect(result["package"]?.map((file) => file.path)).toEqual(["deleted.js", "new.js"]);
  });

  it("keeps unreadable selected paths visible with an explicit status", async () => {
    const cwd = await createRepository({ "blocked.js": "base\n" });
    await rm(path.join(cwd, "blocked.js"));
    await mkdir(path.join(cwd, "blocked.js"));

    const result = await resolveTargets(
      { source: { mode: "changed" } },
      { source: "changed" },
      { cwd: toAbsolutePath(cwd) },
    );

    expect(result["source"]).toHaveLength(1);
    expect(result["source"]?.[0]).toEqual({
      path: "blocked.js",
      text: null,
      status: "unreadable",
      changed: true,
      contentHash: null,
    });
  });

  it("reuses content and Git change status across full and changed modes", async () => {
    const cwd = await createRepository({ "shared.js": "base\n" });
    await writeFile(path.join(cwd, "shared.js"), "dirty\n");

    const result = await resolveTargets(
      { everything: { mode: "full" }, changes: { mode: "changed" } },
      { everything: "full", changes: "changed" },
      {
        cwd: toAbsolutePath(cwd),
        onProgress: (update) => {
          if (update.completed === 1) writeFileSync(path.join(cwd, "shared.js"), "later\n");
        },
      },
    );

    expect(result["everything"]?.[0]).toBe(result["changes"]?.[0]);
    expect(result["everything"]?.[0]).toMatchObject({
      changed: true,
      text: "dirty\n",
      status: "present",
    });
    expect(result["changes"]?.[0]).toMatchObject({
      changed: true,
      text: "dirty\n",
      status: "present",
    });
    expect(result["changes"]?.[0]?.contentHash).toBe(result["everything"]?.[0]?.contentHash);
  });

  it("supports staged and untracked files in a repository without HEAD", async () => {
    const cwd = await createWorkspace({ "staged.js": "staged\n" });
    await git(cwd, ["init", "--quiet"]);
    await git(cwd, ["add", "staged.js"]);
    await writeFile(path.join(cwd, "untracked.js"), "untracked\n");

    const result = await resolveTargets(
      { changes: { mode: "changed" }, indexOnly: { mode: "staged" } },
      { changes: "changed", indexOnly: "staged" },
      { cwd: toAbsolutePath(cwd) },
    );

    expect(result["changes"]?.map((file) => file.path)).toEqual(["staged.js", "untracked.js"]);
    expect(result["indexOnly"]?.map((file) => file.path)).toEqual(["staged.js"]);
  });

  it.each(["changed", "staged"] as const)(
    "fails explicitly for %s outside a Git repository",
    async (mode) => {
      const cwd = await createWorkspace({ "file.js": "content\n" });

      await expect(
        resolveTargets({ source: { mode } }, { source: mode }, { cwd: toAbsolutePath(cwd) }),
      ).rejects.toThrow(`Cannot resolve "${mode}" target outside a valid Git work tree`);
    },
  );
});
