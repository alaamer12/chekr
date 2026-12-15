import { readFile, stat } from "node:fs/promises";
import {
  type ContentHash,
  type FileSnapshot,
  type FileText,
  type RelativePosixPath,
  toContentHash,
} from "../../types/index.ts";
import type { ChekrIndexStore, FileIndexRecord } from "../cache/sqlite-store.ts";
import { fastHashBackendName, hashBuffer } from "../hash/fast-hash.ts";

const SEEN_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // Refresh lastSeenTs at most once per day

export interface IndexedFileEntry {
  readonly absolutePath: string;
  readonly relativePath: RelativePosixPath;
  readonly status: "present" | "deleted" | "unreadable";
  readonly contentHash: ContentHash | null;
  readonly changed: boolean;
  /** Non-null if the file was already read during hashing; null if stat-indexed (lazy read!). */
  readonly preloadedText: FileText | null;
}

export interface SnapshotIndexContext {
  readonly store?: ChekrIndexStore;
  readonly existingIndex: ReadonlyMap<string, FileIndexRecord>;
  readonly updatedRecords: FileIndexRecord[];
}

export type SnapshotReader = (
  absolutePath: string,
  relativePath: RelativePosixPath,
  explicitChanged: boolean | undefined,
  signal: AbortSignal,
) => Promise<IndexedFileEntry>;

/**
 * Stat-first incremental file indexer:
 * - Calls `stat(path, { bigint: true })` once per file.
 * - Matches `(mtimeNs, ctimeNs, ino, size, hashAlgo)` against SQLite `file_index`.
 *   Checking `ctimeNs` + `ino` defeats `touch -r` / `cp -p` mtime preservation with
 *   ZERO extra syscalls!
 * - Reuses `contentHash` with ZERO file reads when unchanged.
 * - Reads once + computes `xxhash64` when modified (or after `git checkout`),
 *   keeping `preloadedText` in memory so it is NEVER read twice.
 */
export function createIndexedSnapshotReader(ctx: SnapshotIndexContext): SnapshotReader {
  const hashAlgo = fastHashBackendName();
  const inFlight = new Map<
    string,
    Promise<{
      readonly status: "present" | "deleted" | "unreadable";
      readonly contentHash: ContentHash | null;
      readonly contentChanged: boolean;
      readonly preloadedText: FileText | null;
    }>
  >();

  function inspectFile(absolutePath: string, signal: AbortSignal) {
    let pending = inFlight.get(absolutePath);
    if (pending !== undefined) return pending;

    pending = (async () => {
      try {
        const info = await stat(absolutePath, { bigint: true });
        const mtimeNs = info.mtimeNs.toString();
        const ctimeNs = info.ctimeNs.toString();
        const ino = info.ino.toString();
        const size = Number(info.size);
        const prev = ctx.existingIndex.get(absolutePath);

        if (
          prev !== undefined &&
          prev.mtimeNs === mtimeNs &&
          prev.ctimeNs === ctimeNs &&
          prev.ino === ino &&
          prev.size === size &&
          prev.hashAlgo === hashAlgo
        ) {
          const now = Date.now();
          if (now - prev.lastSeenTs > SEEN_REFRESH_INTERVAL_MS) {
            ctx.updatedRecords.push({
              ...prev,
              lastSeenTs: now,
            });
          }
          return {
            status: "present" as const,
            contentHash: toContentHash(prev.contentHash),
            contentChanged: false,
            preloadedText: null,
          };
        }

        const content = await readFile(absolutePath, { signal });
        const digest = hashBuffer(content);
        const contentChanged = prev === undefined || prev.contentHash !== digest;

        ctx.updatedRecords.push({
          absPath: absolutePath,
          mtimeNs,
          ctimeNs,
          ino,
          size,
          contentHash: digest,
          hashAlgo,
          lastSeenTs: Date.now(),
        });

        return {
          status: "present" as const,
          contentHash: toContentHash(digest),
          contentChanged,
          preloadedText: content.toString("utf8") as FileText,
        };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code === "ABORT_ERR") throw error;
        const status: "deleted" | "unreadable" =
          code === "ENOENT" || code === "ENOTDIR" ? "deleted" : "unreadable";
        return {
          status,
          contentHash: null,
          contentChanged: true,
          preloadedText: null,
        };
      }
    })();

    inFlight.set(absolutePath, pending);
    return pending;
  }

  return async function readIndexed(
    absolutePath: string,
    relativePath: RelativePosixPath,
    explicitChanged: boolean | undefined,
    signal: AbortSignal,
  ): Promise<IndexedFileEntry> {
    signal.throwIfAborted();
    const inspected = await inspectFile(absolutePath, signal);
    signal.throwIfAborted();

    return Object.freeze({
      absolutePath,
      relativePath,
      status: inspected.status,
      contentHash: inspected.contentHash,
      changed: explicitChanged ?? inspected.contentChanged,
      preloadedText: inspected.preloadedText,
    });
  };
}

export interface HydrateCaches {
  readonly textCache: Map<string, Promise<FileText | null>>;
  readonly snapshotCache: Map<string, Promise<FileSnapshot>>;
}

export function createHydrateCaches(): HydrateCaches {
  return {
    textCache: new Map<string, Promise<FileText | null>>(),
    snapshotCache: new Map<string, Promise<FileSnapshot>>(),
  };
}

/**
 * Hydrate `IndexedFileEntry[]` into frozen `FileSnapshot[]`.
 * When `caches` is shared across overlapping targets (e.g. `source` and `sourceCode`),
 * identical files share the exact same `FileSnapshot` object reference (zero duplicate RAM
 * and strict `toBe` identity preservation!).
 */
export async function hydrateIndexedEntries(
  entries: readonly IndexedFileEntry[],
  signal: AbortSignal,
  concurrency = 64,
  caches: HydrateCaches = createHydrateCaches(),
): Promise<readonly FileSnapshot[]> {
  if (entries.length === 0) return [];
  const { mapConcurrent } = await import("../concurrency/limit.ts");
  const { textCache, snapshotCache } = caches;

  const loadText = (entry: IndexedFileEntry): Promise<FileText | null> => {
    if (entry.preloadedText !== null) return Promise.resolve(entry.preloadedText);
    const existing = textCache.get(entry.absolutePath);
    if (existing !== undefined) return existing;
    const pending = readFile(entry.absolutePath, { encoding: "utf8", signal })
      .then((t) => t as FileText)
      .catch((error: unknown) => {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code === "ABORT_ERR") throw error;
        return null;
      });
    textCache.set(entry.absolutePath, pending);
    return pending;
  };

  return mapConcurrent(
    entries,
    concurrency,
    (entry): Promise<FileSnapshot> => {
      signal.throwIfAborted();
      const snapKey = `${entry.changed ? "1" : "0"}\0${entry.status}\0${entry.relativePath}\0${entry.absolutePath}`;
      const existingSnap = snapshotCache.get(snapKey);
      if (existingSnap !== undefined) return existingSnap;

      const pendingSnap = (async (): Promise<FileSnapshot> => {
        if (entry.status === "deleted") {
          return Object.freeze({
            path: entry.relativePath,
            text: null,
            status: "deleted" as const,
            changed: entry.changed,
            contentHash: null,
          });
        }
        if (entry.status === "unreadable" || entry.contentHash === null) {
          return Object.freeze({
            path: entry.relativePath,
            text: null,
            status: "unreadable" as const,
            changed: entry.changed,
            contentHash: null,
          });
        }
        const text = await loadText(entry);
        if (text === null) {
          return Object.freeze({
            path: entry.relativePath,
            text: null,
            status: "unreadable" as const,
            changed: entry.changed,
            contentHash: null,
          });
        }
        return Object.freeze({
          path: entry.relativePath,
          text,
          status: "present" as const,
          changed: entry.changed,
          contentHash: entry.contentHash,
        });
      })();

      snapshotCache.set(snapKey, pendingSnap);
      return pendingSnap;
    },
    { signal },
  );
}

/**
 * Backward-compatible helper kept for direct callers / unit tests.
 */
export function createSnapshotReader() {
  const ctx: SnapshotIndexContext = {
    existingIndex: new Map(),
    updatedRecords: [],
  };
  const caches = createHydrateCaches();
  const indexedReader = createIndexedSnapshotReader(ctx);
  return async function snapshot(
    absolutePath: string,
    relativePath: RelativePosixPath,
    changed: boolean,
    signal: AbortSignal,
  ): Promise<FileSnapshot> {
    const entry = await indexedReader(absolutePath, relativePath, changed, signal);
    const [hydrated] = await hydrateIndexedEntries([entry], signal, 1, caches);
    return (
      hydrated ??
      Object.freeze({
        path: relativePath,
        text: null,
        status: "unreadable" as const,
        changed,
        contentHash: null,
      })
    );
  };
}
