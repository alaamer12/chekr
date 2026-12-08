import path from "node:path";
import {
  type AbsolutePath,
  type FileSnapshot,
  isTargetMode,
  type ProgressUpdate,
  type RelativePosixPath,
  type TargetDefinition,
  type TargetMode,
  toAbsolutePath,
  toFiniteNumber,
} from "../../types/index.ts";
import { mapConcurrent } from "../concurrency/limit.ts";
import { filterTargetPaths, selectFullPaths } from "./filesystem.ts";
import { selectGitPaths } from "./git.ts";
import { createSnapshotReader } from "./snapshots.ts";

const FILE_READ_CONCURRENCY = 64;

export interface ResolveTargetsOptions {
  readonly cwd: AbsolutePath;
  readonly signal?: AbortSignal;
  readonly onProgress?: (update: ProgressUpdate) => void;
}

export async function resolveTargets(
  targetDefinitions: Readonly<Record<string, TargetDefinition>>,
  selections: Readonly<Record<string, TargetMode>>,
  options: ResolveTargetsOptions,
): Promise<Readonly<Record<string, readonly FileSnapshot[]>>> {
  const cwd = toAbsolutePath(path.resolve(options.cwd));
  const signal = options.signal ?? new AbortController().signal;
  const selectedTargets = Object.entries(selections);
  const snapshot = createSnapshotReader();
  const gitSelections = new Map<string, Promise<readonly RelativePosixPath[]>>();
  const changedSelections = new Map<string, Promise<readonly RelativePosixPath[]>>();
  const resolved: Array<readonly [string, readonly FileSnapshot[]]> = [];

  for (const [index, [targetName, selectedMode]] of selectedTargets.entries()) {
    signal.throwIfAborted();
    const definition = Object.hasOwn(targetDefinitions, targetName)
      ? targetDefinitions[targetName]
      : undefined;
    if (definition === undefined) {
      throw new Error(`Unknown target: ${targetName}`);
    }

    const mode = selectedMode ?? definition.mode ?? "full";
    if (!isTargetMode(mode)) {
      throw new Error(`Invalid mode "${String(mode)}" for target: ${targetName}`);
    }

    const root = toAbsolutePath(path.resolve(cwd, definition.root ?? "."));
    let paths: readonly RelativePosixPath[];
    let changedPaths = new Set<RelativePosixPath>();

    if (mode === "full") {
      const fullPromise = selectFullPaths(root, definition, signal);
      const key = `full\0${root}`;
      let pending = changedSelections.get(key);
      if (pending === undefined) {
        pending = selectGitPaths(root, "changed", signal).catch((error) => {
          if (signal.aborted) throw error;
          return [];
        });
        changedSelections.set(key, pending);
      }
      const [fullPaths, changedList] = await Promise.all([fullPromise, pending]);
      paths = fullPaths;
      changedPaths = new Set(changedList);
    } else {
      const key = `${root}\0${mode}`;
      let pending = gitSelections.get(key);
      if (pending === undefined) {
        pending = selectGitPaths(root, mode, signal);
        gitSelections.set(key, pending);
      }
      paths = filterTargetPaths(await pending, definition);
    }

    const files = await mapConcurrent(
      paths,
      FILE_READ_CONCURRENCY,
      (relativePath) =>
        snapshot(
          path.resolve(root, relativePath),
          relativePath,
          mode !== "full" || changedPaths.has(relativePath),
          signal,
        ),
      { signal },
    );

    resolved.push([targetName, Object.freeze(files)]);
    options.onProgress?.({
      phase: "resolve",
      completed: toFiniteNumber(index + 1),
      total: toFiniteNumber(selectedTargets.length),
    });
    signal.throwIfAborted();
  }

  return Object.freeze(Object.fromEntries(resolved));
}
