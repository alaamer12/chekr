import path from "node:path";
import { filterTargetPaths, selectFullPaths } from "./filesystem.js";
import { selectGitPaths } from "./git.js";
import { createSnapshotReader } from "./snapshots.js";

const TARGET_MODES = new Set(["full", "changed", "staged"]);

/**
 * Resolve each selected named target once into immutable file snapshots.
 *
 * @param {Record<string, import("../../../types/contracts.d.ts").TargetDefinition>} targetDefinitions
 * @param {Record<string, import("../../../types/contracts.d.ts").TargetMode>} selections
 * @param {{ cwd: string, signal?: AbortSignal, onProgress?: (update: import("../../../types/contracts.d.ts").ProgressUpdate) => void }} options
 * @returns {Promise<Record<string, readonly import("../../../types/contracts.d.ts").FileSnapshot[]>>}
 */
export async function resolveTargets(targetDefinitions, selections, options) {
  const cwd = path.resolve(options.cwd);
  const signal = options.signal ?? new AbortController().signal;
  const selectedTargets = Object.entries(selections);
  const snapshot = createSnapshotReader();
  /** @type {Map<string, Promise<string[]>>} */
  const gitSelections = new Map();
  /** @type {Map<string, Promise<string[]>>} */
  const changedSelections = new Map();
  /** @type {Array<[string, readonly import("../../../types/contracts.d.ts").FileSnapshot[]]>} */
  const resolved = [];

  for (const [index, [targetName, selectedMode]] of selectedTargets.entries()) {
    signal.throwIfAborted();
    if (!Object.hasOwn(targetDefinitions, targetName)) {
      throw new Error(`Unknown target: ${targetName}`);
    }

    const definition = targetDefinitions[targetName];
    const mode = selectedMode ?? definition.mode ?? "full";
    if (!TARGET_MODES.has(mode)) {
      throw new Error(`Invalid mode "${mode}" for target: ${targetName}`);
    }

    const root = path.resolve(cwd, definition.root ?? ".");
    let paths;
    let changedPaths = new Set();
    if (mode === "full") {
      paths = await selectFullPaths(root, definition, signal);
      const key = `full\0${root}`;
      let pending = changedSelections.get(key);
      if (!pending) {
        pending = selectGitPaths(root, "changed", signal).catch((error) => {
          if (signal.aborted) throw error;
          return [];
        });
        changedSelections.set(key, pending);
      }
      changedPaths = new Set(await pending);
    } else {
      const key = `${root}\0${mode}`;
      let pending = gitSelections.get(key);
      if (!pending) {
        pending = selectGitPaths(root, mode, signal);
        gitSelections.set(key, pending);
      }
      paths = filterTargetPaths(await pending, definition);
    }

    const files = [];
    for (const relativePath of paths) {
      signal.throwIfAborted();
      files.push(
        await snapshot(
          path.resolve(root, relativePath),
          relativePath,
          mode !== "full" || changedPaths.has(relativePath),
          signal,
        ),
      );
    }

    resolved.push([targetName, Object.freeze(files)]);
    options.onProgress?.({ phase: "resolve", completed: index + 1, total: selectedTargets.length });
    signal.throwIfAborted();
  }

  return Object.freeze(Object.fromEntries(resolved));
}
