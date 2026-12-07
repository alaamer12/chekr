import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import { matchesAny } from "./glob.js";

export function normalizeRelativePath(filePath) {
  const normalized = path.posix.normalize(filePath.replace(/\\/g, "/"));

  if (normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    throw new Error(`Target path must stay inside its root: ${filePath}`);
  }

  return normalized;
}

export function filterTargetPaths(paths, definition) {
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

async function walkFiles(root, signal, isIgnoredDirectory) {
  signal.throwIfAborted();
  const files = [];

  async function walk(directory) {
    signal.throwIfAborted();
    const entries = await readdir(directory, { withFileTypes: true });
    const subdirs = [];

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

export async function selectFullPaths(root, definition, signal) {
  if (Array.isArray(definition.include) && definition.include.length === 0) {
    return [];
  }

  let matcher;
  if (definition.gitignore) {
    const ignorePath = path.resolve(
      root,
      definition.gitignore === true ? ".gitignore" : definition.gitignore,
    );

    try {
      matcher = ignore().add(await readFile(ignorePath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  signal.throwIfAborted();
  const candidates = filterTargetPaths(
    await walkFiles(root, signal, (directory) => matcher?.ignores(directory) ?? false),
    definition,
  );
  return matcher ? candidates.filter((filePath) => !matcher.ignores(filePath)).sort() : candidates;
}
