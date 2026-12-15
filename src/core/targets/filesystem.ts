import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import {
  type AbsolutePath,
  type RelativePosixPath,
  type TargetDefinition,
  toRelativePosixPath,
} from "../../types/index.ts";
import { createLimiter } from "../concurrency/limit.ts";
import { compileGlobMatcher, extractStaticPruneDirs } from "./glob.ts";

const MAX_WALK_CONCURRENCY = 32;

const DEFAULT_SKIPPED_DIRS: ReadonlySet<string> = new Set([
  ".git",
  ".chekr-cache",
  "node_modules",
  ".next",
  ".nuxt",
  ".turbo",
  ".venv",
  "__pycache__",
]);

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

  const matchesInclude = compileGlobMatcher(include);
  const matchesExclude = exclude.length > 0 ? compileGlobMatcher(exclude) : undefined;

  const selected: RelativePosixPath[] = [];
  for (const filePath of paths) {
    if (matchesInclude(filePath) && (matchesExclude === undefined || !matchesExclude(filePath))) {
      selected.push(filePath);
    }
  }

  return [...new Set(selected)].sort();
}

export interface WalkRootOptions {
  readonly signal: AbortSignal;
  readonly isIgnoredDirectory?: (relativeDirectory: string, dirName: string) => boolean;
  readonly includeNodeModules?: boolean;
}

/**
 * Bounded-concurrency directory walker (prevents EMFILE on huge repositories)
 * with early pruning of `.git`, `.chekr-cache`, `node_modules`, and ignored dirs.
 */
export async function walkRootFiles(
  root: AbsolutePath,
  options: WalkRootOptions,
): Promise<readonly RelativePosixPath[]> {
  const { signal, isIgnoredDirectory, includeNodeModules = false } = options;
  signal.throwIfAborted();
  const files: RelativePosixPath[] = [];
  const limit = createLimiter(MAX_WALK_CONCURRENCY);

  async function walk(directory: string): Promise<void> {
    signal.throwIfAborted();
    const entries = await limit(() => readdir(directory, { withFileTypes: true }), signal);
    const subdirs: string[] = [];

    for (const entry of entries) {
      signal.throwIfAborted();
      const absolutePath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        if (
          DEFAULT_SKIPPED_DIRS.has(entry.name) &&
          !(includeNodeModules && entry.name === "node_modules")
        ) {
          continue;
        }
        const relativeDirectory = normalizeRelativePath(path.relative(root, absolutePath));
        if (isIgnoredDirectory?.(`${relativeDirectory}/`, entry.name) === true) {
          continue;
        }
        subdirs.push(absolutePath);
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        files.push(normalizeRelativePath(path.relative(root, absolutePath)));
      }
    }

    if (subdirs.length > 0) {
      await Promise.all(subdirs.map((subdir) => walk(subdir)));
    }
  }

  await walk(root);
  files.sort();
  return files;
}

export async function loadGitignoreMatcher(
  root: AbsolutePath,
  gitignoreSetting: TargetDefinition["gitignore"],
): Promise<ReturnType<typeof ignore> | undefined> {
  if (!gitignoreSetting) return undefined;
  const ignorePath = path.resolve(
    root,
    gitignoreSetting === true ? ".gitignore" : gitignoreSetting,
  );
  try {
    return ignore().add(await readFile(ignorePath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function selectFullPaths(
  root: AbsolutePath,
  definition: TargetDefinition,
  signal: AbortSignal,
  sharedRootWalk?: Promise<readonly RelativePosixPath[]>,
): Promise<readonly RelativePosixPath[]> {
  if (Array.isArray(definition.include) && definition.include.length === 0) {
    return [];
  }

  const matcher = await loadGitignoreMatcher(root, definition.gitignore);
  const { dirNames: prunedDirNames, relPrefixes: prunedPrefixes } = extractStaticPruneDirs(
    definition.exclude,
  );
  const includeNodeModules =
    definition.include?.some((pattern) => pattern.includes("node_modules")) === true;

  signal.throwIfAborted();
  const rawFiles =
    sharedRootWalk !== undefined
      ? await sharedRootWalk
      : await walkRootFiles(root, {
          signal,
          includeNodeModules,
          isIgnoredDirectory: (relDir, dirName) => {
            if (prunedDirNames.has(dirName)) return true;
            const trimmed = relDir.endsWith("/") ? relDir.slice(0, -1) : relDir;
            if (prunedPrefixes.has(trimmed)) return true;
            return matcher?.ignores(relDir) ?? false;
          },
        });

  const candidates = filterTargetPaths(rawFiles, definition);
  return matcher !== undefined
    ? candidates.filter((filePath) => !matcher.ignores(filePath)).sort()
    : candidates;
}
