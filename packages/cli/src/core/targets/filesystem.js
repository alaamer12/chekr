import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import { matchesAny } from "./glob.js";

/** @param {string} filePath */
export function normalizeRelativePath(filePath) {
  const normalized = path.posix.normalize(filePath.replace(/\\/g, "/"));

  if (normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    throw new Error(`Target path must stay inside its root: ${filePath}`);
  }

  return normalized;
}

/**
 * @param {string[]} paths
 * @param {import("../../../types/contracts.d.ts").TargetDefinition} definition
 */
export function filterTargetPaths(paths, definition) {
  const exclude = definition.exclude ?? [];
  const selected = paths.filter(
    (filePath) =>
      matchesAny(filePath, definition.include ?? []) &&
      (!exclude.length || !matchesAny(filePath, exclude)),
  );

  return [...new Set(selected)].sort();
}

/**
 * @param {string} root
 * @param {AbortSignal} signal
 * @param {(relativeDirectory: string) => boolean} isIgnoredDirectory
 * @returns {Promise<string[]>}
 */
async function walkFiles(root, signal, isIgnoredDirectory) {
  signal.throwIfAborted();

  /** @type {string[]} */
  const files = [];

  /** @param {string} directory */
  async function walk(directory) {
    signal.throwIfAborted();
    const entries = await readdir(directory, { withFileTypes: true });

    for (const entry of entries) {
      signal.throwIfAborted();
      const absolutePath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        const relativeDirectory = normalizeRelativePath(path.relative(root, absolutePath));
        if (entry.name !== ".git" && !isIgnoredDirectory(`${relativeDirectory}/`)) {
          await walk(absolutePath);
        }
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        files.push(normalizeRelativePath(path.relative(root, absolutePath)));
      }
    }
  }

  await walk(root);
  return files;
}

/**
 * @param {string} root
 * @param {import("../../../types/contracts.d.ts").TargetDefinition} definition
 * @param {AbortSignal} signal
 */
export async function selectFullPaths(root, definition, signal) {
  let matcher;
  if (definition.gitignore) {
    const ignorePath = path.resolve(
      root,
      definition.gitignore === true ? ".gitignore" : definition.gitignore,
    );

    try {
      matcher = ignore().add(await readFile(ignorePath, "utf8"));
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") throw error;
    }
  }

  signal.throwIfAborted();
  const candidates = filterTargetPaths(
    await walkFiles(root, signal, (directory) => matcher?.ignores(directory) ?? false),
    definition,
  );
  return matcher ? candidates.filter((filePath) => !matcher.ignores(filePath)).sort() : candidates;
}
