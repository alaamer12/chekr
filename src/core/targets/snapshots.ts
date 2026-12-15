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
 * - Calls `stat(path, { bigint: true })` first.
 * - If `(mtimeNs, size, hashAlgo)` matches the SQLite `file_index`, reuses `contentHash`
 *   with ZERO file reads (Vite-level speed!).
 * - If stat changed (including across `git checkout`, `git rebase`, `git reset`, or manual edits),
 *   reads the file ONCE, computes `xxhash64`, compares against the previous hash to determine
 *   true `changed`, and keeps `preloadedText` in memory so it is NEVER read twice!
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
        const size = Number(info.size);
        const prev = ctx.existingIndex.get(absolutePath);

        if (
          prev !== undefined &&
          prev.mtimeNs === mtimeNs &&
          prev.size === size &&
          prev.hashAlgo === hashAlgo
        ) {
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

/**
 * Hydrate `IndexedFileEntry[]` into full `FileSnapshot[]` ONLY when a checker
 * actually needs to run (cache miss) or when terminal source excerpts are needed.
 * Files already read during hashing reuse `preloadedText` with zero duplicate I/O.
 */
export async function hydrateIndexedEntries(
  entries: readonly IndexedFileEntry[],
  signal: AbortSignal,
  concurrency = 64,
): Promise<readonly FileSnapshot[]> {
  if (entries.length === 0) return [];
  const { mapConcurrent } = await import("../concurrency/limit.ts");
  const textCache = new Map<string, Promise<FileText | null>>();

  const loadText = (entry: IndexedFileEntry): Promise<FileText | null> => {
    if (entry.preloadedText !== null) return Promise.resolve(entry.preloadedText);
    const existing = textCache.get(entry.absolutePath);
    if (existing !== undefined) return existing;
    const p = readFile(entry.absolutePath, { encoding: "utf8", signal })
      .then((t) => t as FileText)
      .catch((error: unknown) => {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code === "ABORT_ERR") throw error;
        return null;
      });
    textCache.set(entry.absolutePath, p);
    return p;
  };

  return mapConcurrent(
    entries,
    concurrency,
    async (entry): Promise<FileSnapshot> => {
      signal.throwIfAborted();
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
    },
    { signal },
  );
}

/**
 * Legacy helper kept for direct callers / existing unit tests.
 */
export function createSnapshotReader() {
  const ctx: SnapshotIndexContext = {
    existingIndex: new Map(),
    updatedRecords: [],
  };
  const indexedReader = createIndexedSnapshotReader(ctx);
  return async function snapshot(
    absolutePath: string,
    relativePath: RelativePosixPath,
    changed: boolean,
    signal: AbortSignal,
  ): Promise<FileSnapshot> {
    const entry = await indexedReader(absolutePath, relativePath, changed, signal);
    const [hydrated] = await hydrateIndexedEntries([entry], signal, 1);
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
