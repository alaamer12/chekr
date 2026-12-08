import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import {
  type AbsolutePath,
  type RelativePosixPath,
  type TargetDefinition,
  toRelativePosixPath,
} from "../../types/index.ts";
import { matchesAny } from "./glob.ts";

export function normalizeRelativePath(filePath: string): RelativePosixPath {
  const normalized = path.posix.normalize(filePath.replace(/\\/g, "/"));

  if (normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    throw new Error(`Target path must stay inside its root: ${filePath}`);
  }

  return toRelativePosixPath(normalized, "targetPath");
}

export function filterTargetPaths(
  paths: readonly RelativePosixPath[],
  definition: TargetDefinition,
): readonly RelativePosixPath[] {
  const include = definition.include;
  const exclude = definition.exclude ?? [];
  if (Array.isArray(include) && include.length === 0) return [];

  const selected = paths.filter(
    (filePath) =>
      (include === undefined || matchesAny(filePath, include)) &&
      (exclude.length === 0 || !matchesAny(filePath, exclude)),
  );

  return [...new Set(selected)].sort();
}

async function walkFiles(
  root: AbsolutePath,
  signal: AbortSignal,
  isIgnoredDirectory: (relativeDirectory: string) => boolean,
): Promise<readonly RelativePosixPath[]> {
  signal.throwIfAborted();
  const files: RelativePosixPath[] = [];

  async function walk(directory: string): Promise<void> {
    signal.throwIfAborted();
    const entries = await readdir(directory, { withFileTypes: true });
    const subdirs: string[] = [];

    for (const entry of entries) {
      signal.throwIfAborted();
      const absolutePath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        const relativeDirectory = normalizeRelativePath(path.relative(root, absolutePath));
        if (entry.name !== ".git" && !isIgnoredDirectory(`${relativeDirectory}/`)) {
          subdirs.push(absolutePath);
        }
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        files.push(normalizeRelativePath(path.relative(root, absolutePath)));
      }
    }

    if (subdirs.length > 0) {
      await Promise.all(subdirs.map((subdir) => walk(subdir)));
    }
  }

  await walk(root);
  return files;
}

export async function selectFullPaths(
  root: AbsolutePath,
  definition: TargetDefinition,
  signal: AbortSignal,
): Promise<readonly RelativePosixPath[]> {
  if (Array.isArray(definition.include) && definition.include.length === 0) {
    return [];
  }

  let matcher: ReturnType<typeof ignore> | undefined;
  if (definition.gitignore) {
    const ignorePath = path.resolve(
      root,
      definition.gitignore === true ? ".gitignore" : definition.gitignore,
    );

    try {
      matcher = ignore().add(await readFile(ignorePath, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw error;
    }
  }

  signal.throwIfAborted();
  const candidates = filterTargetPaths(
    await walkFiles(root, signal, (directory) => matcher?.ignores(directory) ?? false),
    definition,
  );
  return matcher !== undefined
    ? candidates.filter((filePath) => !matcher.ignores(filePath)).sort()
    : candidates;
}
