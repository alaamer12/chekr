import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cacheIoWarning } from "../../errors/index.ts";
import type {
  AbsolutePath,
  CheckerCache,
  CheckerName,
  ChekrWarning,
  PackageVersion,
  ResolvedParameterBag,
  SourceHash,
  TargetFingerprint,
  TargetName,
} from "../../types/index.ts";
import { hashString, stableStringify } from "../hash/fast-hash.ts";
import type { ChekrIndexStore } from "./sqlite-store.ts";

export interface CreateCheckerCacheOptions {
  readonly cwd: AbsolutePath;
  readonly checkerName: CheckerName;
  readonly checkerSourceHash: SourceHash;
  readonly params: ResolvedParameterBag;
  readonly targetName: TargetName;
  /**
   * Kept in options for backward compatibility, but intentionally EXCLUDED from
   * the per-item KV namespace so modifying 1 file does NOT poison cached ASTs /
   * analyses of the other 999 unchanged files!
   */
  readonly targetFingerprint?: TargetFingerprint;
  readonly version: PackageVersion;
  readonly envFingerprint?: string;
  readonly store?: ChekrIndexStore;
  readonly enabled?: boolean;
  readonly onWarning?: (warning: ChekrWarning) => void;
}

/**
 * Unpoisoned per-checker key-value cache:
 * - Scoped by `(version, checkerName, checkerSourceHash, params)` — NOT by whole-target fingerprint!
 * - Backed by SQLite WAL (`ChekrIndexStore`) when available, with an in-memory L0 map
 *   and atomic temp-file fallback (properly cleaning up `.tmp` files on Windows rename errors).
 */
export function createCheckerCache(options: CreateCheckerCacheOptions): CheckerCache {
  const {
    cwd,
    checkerName,
    checkerSourceHash,
    params,
    version,
    envFingerprint = "",
    store,
    enabled = true,
    onWarning,
  } = options;

  if (!enabled) {
    return {
      async get<TValue = unknown>(): Promise<TValue | undefined> {
        return undefined;
      },
      async set(): Promise<void> {},
      async getMany<TValue = unknown>(): Promise<ReadonlyMap<string, TValue>> {
        return new Map();
      },
      async setMany(): Promise<void> {},
    };
  }

  const scopeKey = hashString(
    stableStringify({
      version,
      envFingerprint,
      checkerName,
      checkerSourceHash,
      params,
    }),
  );

  // Fast L0 in-memory layer inside the current execution unit
  const mem = new Map<string, unknown>();

  if (store !== undefined) {
    return {
      async get<TValue = unknown>(key: string): Promise<TValue | undefined> {
        if (mem.has(key)) return mem.get(key) as TValue;
        try {
          const raw = store.getCheckerKv(scopeKey, key);
          if (raw === undefined) return undefined;
          const parsed = JSON.parse(raw) as TValue;
          mem.set(key, parsed);
          return parsed;
        } catch (error) {
          onWarning?.(cacheIoWarning(checkerName, "read", error));
          return undefined;
        }
      },

      async set(key: string, value: unknown): Promise<void> {
        const serialized = JSON.stringify(value);
        if (serialized === undefined) return;
        mem.set(key, value);
        try {
          store.setCheckerKvBatch(scopeKey, [[key, serialized]]);
        } catch (error) {
          onWarning?.(cacheIoWarning(checkerName, "write", error));
        }
      },

      async getMany<TValue = unknown>(
        keys: readonly string[],
      ): Promise<ReadonlyMap<string, TValue>> {
        const out = new Map<string, TValue>();
        const missing: string[] = [];
        for (const key of keys) {
          if (mem.has(key)) out.set(key, mem.get(key) as TValue);
          else missing.push(key);
        }
        if (missing.length === 0) return out;
        try {
          const rows = store.getCheckerKvMany(scopeKey, missing);
          for (const [key, raw] of rows) {
            const parsed = JSON.parse(raw) as TValue;
            mem.set(key, parsed);
            out.set(key, parsed);
          }
        } catch (error) {
          onWarning?.(cacheIoWarning(checkerName, "read", error));
        }
        return out;
      },

      async setMany(entries: ReadonlyArray<readonly [string, unknown]>): Promise<void> {
        const serializedBatch: Array<readonly [string, string]> = [];
        for (const [key, value] of entries) {
          const serialized = JSON.stringify(value);
          if (serialized === undefined) continue;
          mem.set(key, value);
          serializedBatch.push([key, serialized]);
        }
        if (serializedBatch.length === 0) return;
        try {
          store.setCheckerKvBatch(scopeKey, serializedBatch);
        } catch (error) {
          onWarning?.(cacheIoWarning(checkerName, "write", error));
        }
      },
    };
  }

  // Fallback for isolated worker processes without direct Main-Thread SQLite handle:
  // Unpoisoned directory + guaranteed .tmp cleanup on Windows EBUSY/EPERM.
  const root = join(cwd, ".chekr-cache", "kv", scopeKey);
  let dirReady = false;

  const ensureDir = async (): Promise<void> => {
    if (dirReady) return;
    await mkdir(root, { recursive: true });
    dirReady = true;
  };

  return {
    async get<TValue = unknown>(key: string): Promise<TValue | undefined> {
      if (mem.has(key)) return mem.get(key) as TValue;
      try {
        const raw = await readFile(join(root, `${hashString(key)}.json`), "utf8");
        const parsed = JSON.parse(raw) as TValue;
        mem.set(key, parsed);
        return parsed;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code !== "ENOENT") {
          onWarning?.(cacheIoWarning(checkerName, "read", error));
        }
        return undefined;
      }
    },

    async set(key: string, value: unknown): Promise<void> {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) return;
      mem.set(key, value);

      const filePath = join(root, `${hashString(key)}.json`);
      const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await ensureDir();
        await writeFile(temporary, serialized, "utf8");
        await rename(temporary, filePath);
      } catch (error) {
        try {
          await unlink(temporary);
        } catch {
          // Ignore cleanup failure.
        }
        onWarning?.(cacheIoWarning(checkerName, "write", error));
      }
    },

    async getMany<TValue = unknown>(keys: readonly string[]): Promise<ReadonlyMap<string, TValue>> {
      const out = new Map<string, TValue>();
      await Promise.all(
        keys.map(async (key) => {
          const value = await this.get<TValue>(key);
          if (value !== undefined) out.set(key, value);
        }),
      );
      return out;
    },

    async setMany(entries: ReadonlyArray<readonly [string, unknown]>): Promise<void> {
      await Promise.all(entries.map(([key, value]) => this.set(key, value)));
    },
  };
}
