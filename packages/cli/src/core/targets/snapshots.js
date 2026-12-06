import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export function createSnapshotReader() {
  /** @type {Map<string, Promise<{ text: string | null; status: "present" | "deleted" | "unreadable"; contentHash: string | null }>>} */
  const reads = new Map();
  /** @type {Map<string, import("../../../types/contracts.d.ts").FileSnapshot>} */
  const snapshots = new Map();

  /**
   * @param {string} absolutePath
   * @param {AbortSignal} signal
   */
  function read(absolutePath, signal) {
    let pending = reads.get(absolutePath);
    if (pending) return pending;

    pending = (async () => {
      try {
        const content = await readFile(absolutePath, { signal });
        return Object.freeze({
          text: content.toString("utf8"),
          status: /** @type {const} */ ("present"),
          contentHash: createHash("sha256").update(content).digest("hex"),
        });
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code === "ABORT_ERR") throw error;
        const code = /** @type {NodeJS.ErrnoException} */ (error).code;
        const status =
          code === "ENOENT" || code === "ENOTDIR"
            ? /** @type {const} */ ("deleted")
            : /** @type {const} */ ("unreadable");
        return Object.freeze({ text: null, status, contentHash: null });
      }
    })();

    reads.set(absolutePath, pending);
    return pending;
  }

  /**
   * @param {string} absolutePath
   * @param {string} relativePath
   * @param {boolean} changed
   * @param {AbortSignal} signal
   * @returns {Promise<import("../../../types/contracts.d.ts").FileSnapshot>}
   */
  return async function snapshot(absolutePath, relativePath, changed, signal) {
    signal.throwIfAborted();
    const key = `${changed ? "changed" : "unchanged"}\0${relativePath}\0${absolutePath}`;
    const cached = snapshots.get(key);
    if (cached) return cached;

    const file = await read(absolutePath, signal);
    signal.throwIfAborted();
    const result = Object.freeze({
      path: relativePath,
      text: file.text,
      status: file.status,
      changed,
      contentHash: file.contentHash,
    });
    snapshots.set(key, result);
    return result;
  };
}
