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
import type { ChekrIndexStore, FileIndexRecord } from "../cache/sqlite-store.ts";
import { mapConcurrent } from "../concurrency/limit.ts";
import { filterTargetPaths, selectFullPaths, walkRootFiles } from "./filesystem.ts";
import { selectGitPaths } from "./git.ts";
import {
  createHydrateCaches,
  createIndexedSnapshotReader,
  hydrateIndexedEntries,
  type IndexedFileEntry,
} from "./snapshots.ts";

const FILE_STAT_CONCURRENCY = 64;

export interface ResolveTargetsOptions {
  readonly cwd: AbsolutePath;
  readonly signal?: AbortSignal;
  readonly store?: ChekrIndexStore;
  readonly onProgress?: (update: ProgressUpdate) => void;
}

export interface ResolvedIndexedTargets {
  readonly entriesByTarget: Readonly<Record<string, readonly IndexedFileEntry[]>>;
  readonly hydrateTarget: (targetName: string) => Promise<readonly FileSnapshot[]>;
  readonly hydrateSubset: (
    targetName: string,
    subset: readonly IndexedFileEntry[],
  ) => Promise<readonly FileSnapshot[]>;
  readonly hydratePaths: (
    relPaths: ReadonlySet<string>,
  ) => Promise<Readonly<Record<string, string>>>;
}

export async function resolveIndexedTargets(
  targetDefinitions: Readonly<Record<string, TargetDefinition>>,
  selections: Readonly<Record<string, TargetMode>>,
  options: ResolveTargetsOptions,
): Promise<ResolvedIndexedTargets> {
  const cwd = toAbsolutePath(path.resolve(options.cwd));
  const signal = options.signal ?? new AbortController().signal;
  const selectedTargets = Object.entries(selections);

  const fullTargetCountByRoot = new Map<string, number>();
  const includeNodeModulesByRoot = new Map<string, boolean>();
  for (const [targetName, selectedMode] of selectedTargets) {
    const def = Object.hasOwn(targetDefinitions, targetName)
      ? targetDefinitions[targetName]
      : undefined;
    if (def === undefined) throw new Error(`Unknown target: ${targetName}`);
    const mode = selectedMode ?? def.mode ?? "full";
    if (!isTargetMode(mode)) {
      throw new Error(`Invalid mode "${String(mode)}" for target: ${targetName}`);
    }
    if (mode === "full") {
      const root = toAbsolutePath(path.resolve(cwd, def.root ?? "."));
      fullTargetCountByRoot.set(root, (fullTargetCountByRoot.get(root) ?? 0) + 1);
      if (def.include?.some((p) => p.includes("node_modules")) === true) {
        includeNodeModulesByRoot.set(root, true);
      }
    }
  }

  const sharedWalksByRoot = new Map<string, Promise<readonly RelativePosixPath[]>>();
  for (const [root, count] of fullTargetCountByRoot) {
    if (count > 1) {
      sharedWalksByRoot.set(
        root,
        walkRootFiles(toAbsolutePath(root), {
          signal,
          includeNodeModules: includeNodeModulesByRoot.get(root) === true,
        }),
      );
    }
  }

  const gitSelections = new Map<string, Promise<readonly RelativePosixPath[]>>();

  const pathsByTarget = await Promise.all(
    selectedTargets.map(async ([targetName, selectedMode]) => {
      signal.throwIfAborted();
      const definition = targetDefinitions[targetName];
      if (definition === undefined) throw new Error(`Unknown target: ${targetName}`);
      const mode = selectedMode ?? definition.mode ?? "full";
      const root = toAbsolutePath(path.resolve(cwd, definition.root ?? "."));

      let paths: readonly RelativePosixPath[];
      if (mode === "full") {
        paths = await selectFullPaths(root, definition, signal, sharedWalksByRoot.get(root));
      } else {
        const key = `${root}\0${mode}`;
        let pending = gitSelections.get(key);
        if (pending === undefined) {
          pending = selectGitPaths(root, mode, signal);
          gitSelections.set(key, pending);
        }
        paths = filterTargetPaths(await pending, definition);
      }
      return { targetName, mode, root, paths };
    }),
  );

  const allAbsPaths = new Set<string>();
  for (const { root, paths } of pathsByTarget) {
    for (const rel of paths) allAbsPaths.add(path.resolve(root, rel));
  }

  const existingIndex =
    options.store !== undefined
      ? options.store.getFileIndexBatch([...allAbsPaths])
      : new Map<string, FileIndexRecord>();
  const updatedRecords: FileIndexRecord[] = [];
  const readIndexed = createIndexedSnapshotReader({
    ...(options.store !== undefined ? { store: options.store } : {}),
    existingIndex,
    updatedRecords,
  });

  const entriesList: Array<readonly [string, readonly IndexedFileEntry[]]> = [];
  for (const [index, { targetName, mode, root, paths }] of pathsByTarget.entries()) {
    signal.throwIfAborted();
    const explicitChanged = mode !== "full" ? true : undefined;
    const entries = await mapConcurrent(
      paths,
      FILE_STAT_CONCURRENCY,
      (relativePath) =>
        readIndexed(path.resolve(root, relativePath), relativePath, explicitChanged, signal),
      { signal },
    );
    entriesList.push([targetName, Object.freeze(entries)]);
    options.onProgress?.({
      phase: "resolve",
      completed: toFiniteNumber(index + 1),
      total: toFiniteNumber(pathsByTarget.length),
    });
  }

  if (options.store !== undefined && updatedRecords.length > 0) {
    options.store.upsertFileIndexBatch(updatedRecords);
  }

  const entriesByTarget: Readonly<Record<string, readonly IndexedFileEntry[]>> = Object.freeze(
    Object.fromEntries(entriesList),
  );
  // Shared hydration caches guarantee identical FileSnapshot references across overlapping targets!
  const sharedHydrateCaches = createHydrateCaches();
  const hydratedTargetsCache = new Map<string, Promise<readonly FileSnapshot[]>>();

  return {
    entriesByTarget,

    hydrateTarget(targetName: string): Promise<readonly FileSnapshot[]> {
      const existing = hydratedTargetsCache.get(targetName);
      if (existing !== undefined) return existing;
      const entries = entriesByTarget[targetName] ?? [];
      const pending = hydrateIndexedEntries(
        entries,
        signal,
        FILE_STAT_CONCURRENCY,
        sharedHydrateCaches,
      );
      hydratedTargetsCache.set(targetName, pending);
      return pending;
    },

    hydrateSubset(
      _targetName: string,
      subset: readonly IndexedFileEntry[],
    ): Promise<readonly FileSnapshot[]> {
      return hydrateIndexedEntries(subset, signal, FILE_STAT_CONCURRENCY, sharedHydrateCaches);
    },

    async hydratePaths(relPaths: ReadonlySet<string>): Promise<Readonly<Record<string, string>>> {
      if (relPaths.size === 0) return {};
      const needed: IndexedFileEntry[] = [];
      const seen = new Set<string>();
      for (const entries of Object.values(entriesByTarget)) {
        for (const entry of entries) {
          if (
            entry.status === "present" &&
            relPaths.has(entry.relativePath) &&
            !seen.has(entry.relativePath)
          ) {
            seen.add(entry.relativePath);
            needed.push(entry);
          }
        }
      }
      const hydrated = await hydrateIndexedEntries(
        needed,
        signal,
        FILE_STAT_CONCURRENCY,
        sharedHydrateCaches,
      );
      const out: Record<string, string> = {};
      for (const snap of hydrated) {
        if (snap.status === "present") out[snap.path] = snap.text;
      }
      return out;
    },
  };
}

export async function resolveTargets(
  targetDefinitions: Readonly<Record<string, TargetDefinition>>,
  selections: Readonly<Record<string, TargetMode>>,
  options: ResolveTargetsOptions,
): Promise<Readonly<Record<string, readonly FileSnapshot[]>>> {
  const indexed = await resolveIndexedTargets(targetDefinitions, selections, options);
  const pairs = await Promise.all(
    Object.keys(indexed.entriesByTarget).map(
      async (name) => [name, Object.freeze(await indexed.hydrateTarget(name))] as const,
    ),
  );
  return Object.freeze(Object.fromEntries(pairs));
}
