import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  type ContentHash,
  type FileSnapshot,
  type RelativePosixPath,
  toContentHash,
} from "../../types/index.ts";

type RawFileRead =
  | { readonly text: string; readonly status: "present"; readonly contentHash: ContentHash }
  | { readonly text: null; readonly status: "deleted" | "unreadable"; readonly contentHash: null };

export type SnapshotReader = (
  absolutePath: string,
  relativePath: RelativePosixPath,
  changed: boolean,
  signal: AbortSignal,
) => Promise<FileSnapshot>;

export function createSnapshotReader(): SnapshotReader {
  const reads = new Map<string, Promise<RawFileRead>>();
  const snapshots = new Map<string, FileSnapshot>();

  function read(absolutePath: string, signal: AbortSignal): Promise<RawFileRead> {
    let pending = reads.get(absolutePath);
    if (pending !== undefined) return pending;

    pending = (async (): Promise<RawFileRead> => {
      try {
        const content = await readFile(absolutePath, { signal });
        return Object.freeze({
          text: content.toString("utf8"),
          status: "present" as const,
          contentHash: toContentHash(createHash("sha256").update(content).digest("hex")),
        });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code === "ABORT_ERR") throw error;
        const status: "deleted" | "unreadable" =
          code === "ENOENT" || code === "ENOTDIR" ? "deleted" : "unreadable";
        return Object.freeze({ text: null, status, contentHash: null });
      }
    })();

    reads.set(absolutePath, pending);
    return pending;
  }

  return async function snapshot(
    absolutePath: string,
    relativePath: RelativePosixPath,
    changed: boolean,
    signal: AbortSignal,
  ): Promise<FileSnapshot> {
    signal.throwIfAborted();
    const key = `${changed ? "changed" : "unchanged"}\0${relativePath}\0${absolutePath}`;
    const cached = snapshots.get(key);
    if (cached !== undefined) return cached;

    const file = await read(absolutePath, signal);
    signal.throwIfAborted();

    const result: FileSnapshot =
      file.status === "present"
        ? Object.freeze({
            path: relativePath,
            text: file.text,
            status: "present" as const,
            changed,
            contentHash: file.contentHash,
          })
        : file.status === "deleted"
          ? Object.freeze({
              path: relativePath,
              text: null,
              status: "deleted" as const,
              changed,
              contentHash: null,
            })
          : Object.freeze({
              path: relativePath,
              text: null,
              status: "unreadable" as const,
              changed,
              contentHash: null,
            });

    snapshots.set(key, result);
    return result;
  };
}
