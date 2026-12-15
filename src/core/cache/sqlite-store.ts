import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AbsolutePath } from "../../types/index.ts";

export type CacheBackendKind = "bun:sqlite" | "node:sqlite" | "better-sqlite3" | "json-snapshot";

export interface FileIndexRecord {
  readonly absPath: string;
  readonly mtimeNs: string;
  readonly ctimeNs: string;
  readonly ino: string;
  readonly size: number;
  readonly contentHash: string;
  readonly hashAlgo: string;
  readonly lastSeenTs: number;
}

export interface FileResultEntry {
  readonly relPath: string;
  readonly contentHash: string;
  readonly outcomeJson: string;
}

interface SqliteStatement {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
  run(...params: unknown[]): unknown;
}

interface SqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS file_index (
  abs_path TEXT PRIMARY KEY,
  mtime_ns TEXT NOT NULL,
  ctime_ns TEXT NOT NULL,
  ino TEXT NOT NULL,
  size INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  hash_algo TEXT NOT NULL,
  last_seen_ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_file_index_seen ON file_index(last_seen_ts);
CREATE TABLE IF NOT EXISTS checker_meta (
  cache_key TEXT PRIMARY KEY,
  meta_json TEXT NOT NULL,
  last_hit_ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checker_meta_hit ON checker_meta(last_hit_ts);
CREATE TABLE IF NOT EXISTS unit_outcomes (
  cache_key TEXT PRIMARY KEY,
  checker_name TEXT NOT NULL,
  target_fingerprint TEXT NOT NULL,
  outcome_json TEXT NOT NULL,
  last_hit_ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unit_outcomes_hit ON unit_outcomes(last_hit_ts);
CREATE TABLE IF NOT EXISTS file_results (
  scope_key TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  outcome_json TEXT NOT NULL,
  last_hit_ts INTEGER NOT NULL,
  PRIMARY KEY (scope_key, rel_path, content_hash)
);
CREATE INDEX IF NOT EXISTS idx_file_results_scope_hit ON file_results(scope_key, last_hit_ts);
CREATE TABLE IF NOT EXISTS checker_kv (
  scope_key TEXT NOT NULL,
  item_key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  last_hit_ts INTEGER NOT NULL,
  PRIMARY KEY (scope_key, item_key)
);
CREATE INDEX IF NOT EXISTS idx_checker_kv_hit ON checker_kv(last_hit_ts);
`;

const MAX_CACHE_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days LRU retention
const TOUCH_INTERVAL_MS = 60 * 60 * 1000; // Only refresh last_hit_ts if >1h old (0 writes on warm hits!)
const PRUNE_INTERVAL_MS = 10 * 60 * 1000; // At most one prune sweep every 10 minutes
const MAX_FILE_INDEX = 200_000;
const MAX_CHECKER_META = 1_000;
const MAX_UNIT_OUTCOMES = 2_000;
const MAX_FILE_RESULTS = 100_000;
const MAX_CHECKER_KV = 50_000;

interface JsonSnapshotPayload {
  readonly schemaVersion: 2;
  lastPruneTs: number;
  readonly fileIndex: Record<string, FileIndexRecord>;
  readonly checkerMeta: Record<string, { readonly metaJson: string; readonly lastHitTs: number }>;
  readonly unitOutcomes: Record<
    string,
    {
      readonly checkerName: string;
      readonly targetFingerprint: string;
      readonly outcomeJson: string;
      readonly lastHitTs: number;
    }
  >;
  readonly fileResults: Record<
    string,
    { readonly outcomeJson: string; readonly lastHitTs: number }
  >;
  readonly checkerKv: Record<string, { readonly valueJson: string; readonly lastHitTs: number }>;
}

function emptySnapshot(): JsonSnapshotPayload {
  return {
    schemaVersion: 2,
    lastPruneTs: 0,
    fileIndex: {},
    checkerMeta: {},
    unitOutcomes: {},
    fileResults: {},
    checkerKv: {},
  };
}

async function unlinkQuietly(filePath: string): Promise<void> {
  try {
    await unlink(filePath);
  } catch {
    // Ignore missing files.
  }
}

async function tryOpenSqlite(
  dbPath: string,
): Promise<{ readonly backend: CacheBackendKind; readonly db: SqliteDatabaseLike } | undefined> {
  const isBun = Boolean((process.versions as Readonly<Record<string, string | undefined>>)["bun"]);

  if (isBun) {
    try {
      const modName = "bun:sqlite";
      const mod = (await import(modName)) as {
        readonly Database?: new (
          path: string,
        ) => {
          exec(sql: string): void;
          query(sql: string): SqliteStatement;
          close(): void;
        };
      };
      if (typeof mod.Database === "function") {
        const raw = new mod.Database(dbPath);
        return {
          backend: "bun:sqlite",
          db: {
            exec: (sql: string) => raw.exec(sql),
            prepare: (sql: string) => raw.query(sql),
            close: () => raw.close(),
          },
        };
      }
    } catch {
      // Fall through to node:sqlite.
    }
  }

  try {
    const modName = "node:sqlite";
    const mod = (await import(modName)) as {
      readonly DatabaseSync?: new (path: string) => SqliteDatabaseLike;
    };
    if (typeof mod.DatabaseSync === "function") {
      const raw = new mod.DatabaseSync(dbPath);
      return { backend: "node:sqlite", db: raw };
    }
  } catch {
    // Node < 22.5 or --no-experimental-sqlite.
  }

  try {
    const modName = "better-sqlite3";
    const mod = (await import(modName)) as {
      readonly default?: new (path: string) => SqliteDatabaseLike;
    };
    if (typeof mod.default === "function") {
      const raw = new mod.default(dbPath);
      return { backend: "better-sqlite3", db: raw };
    }
  } catch {
    // Fall back to compact atomic JSON snapshot.
  }

  return undefined;
}

function configureAndVerifySqlite(db: SqliteDatabaseLike): void {
  db.exec("PRAGMA busy_timeout = 10000;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA temp_store = MEMORY;");
  const check = db.prepare("PRAGMA quick_check(1)").get();
  const status = check !== undefined ? String(Object.values(check)[0] ?? "") : "";
  if (status.toLowerCase() !== "ok") {
    throw new Error(`SQLite integrity quick_check failed: ${status}`);
  }
  db.exec(SCHEMA_SQL);
}

/**
 * Single-writer persistent cache & file-stat index store (Schema v4):
 * - Zero SQLite writes, zero WAL checkpoints, and zero LRU sweeps on warm read-only hits.
 * - Includes `ctime_ns` and `ino` in `file_index` to defeat `touch -r` / `cp -p` mtime spoofing.
 * - Prunes `file_index` alongside `unit_outcomes`, `file_results`, `checker_kv`, and `checker_meta`.
 * - Self-heals corrupted SQLite databases automatically via `PRAGMA quick_check(1)`.
 */
export class ChekrIndexStore {
  public readonly backend: CacheBackendKind;
  public readonly dbPath: string;
  public readonly recoveredFromCorruption: boolean;
  private readonly db: SqliteDatabaseLike | undefined;
  private readonly jsonPath: string;
  private jsonState: JsonSnapshotPayload;
  private writeCount = 0;
  private closed = false;

  private constructor(
    backend: CacheBackendKind,
    dbPath: string,
    jsonPath: string,
    db: SqliteDatabaseLike | undefined,
    jsonState: JsonSnapshotPayload,
    recoveredFromCorruption: boolean,
  ) {
    this.backend = backend;
    this.dbPath = dbPath;
    this.jsonPath = jsonPath;
    this.db = db;
    this.jsonState = jsonState;
    this.recoveredFromCorruption = recoveredFromCorruption;
  }

  public static async open(cwd: AbsolutePath): Promise<ChekrIndexStore> {
    const cacheDir = join(cwd, ".chekr-cache");
    const dbPath = join(cacheDir, "chekr-v4.db");
    const jsonPath = join(cacheDir, "chekr-v4-snapshot.json");
    await mkdir(cacheDir, { recursive: true });

    let recovered = false;
    let opened = await tryOpenSqlite(dbPath);
    if (opened !== undefined) {
      try {
        configureAndVerifySqlite(opened.db);
        return new ChekrIndexStore(
          opened.backend,
          dbPath,
          jsonPath,
          opened.db,
          emptySnapshot(),
          false,
        );
      } catch {
        try {
          opened.db.close();
        } catch {
          // Ignore close failure on corrupted handle.
        }
        await Promise.all([
          unlinkQuietly(dbPath),
          unlinkQuietly(`${dbPath}-wal`),
          unlinkQuietly(`${dbPath}-shm`),
        ]);
        recovered = true;
        opened = await tryOpenSqlite(dbPath);
        if (opened !== undefined) {
          try {
            configureAndVerifySqlite(opened.db);
            return new ChekrIndexStore(
              opened.backend,
              dbPath,
              jsonPath,
              opened.db,
              emptySnapshot(),
              true,
            );
          } catch {
            try {
              opened.db.close();
            } catch {
              // Fall back to JSON snapshot.
            }
          }
        }
      }
    }

    let state = emptySnapshot();
    try {
      const raw = await readFile(jsonPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<JsonSnapshotPayload>;
      if (parsed.schemaVersion === 2) {
        state = {
          schemaVersion: 2,
          lastPruneTs: typeof parsed.lastPruneTs === "number" ? parsed.lastPruneTs : 0,
          fileIndex: parsed.fileIndex ?? {},
          checkerMeta: parsed.checkerMeta ?? {},
          unitOutcomes: parsed.unitOutcomes ?? {},
          fileResults: parsed.fileResults ?? {},
          checkerKv: parsed.checkerKv ?? {},
        };
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== "ENOENT") {
        recovered = true;
      }
    }

    return new ChekrIndexStore("json-snapshot", dbPath, jsonPath, undefined, state, recovered);
  }

  // --- Layer 0: Stat-First File Index (mtime + ctime + ino + size) ---

  public getFileIndexBatch(absPaths: readonly string[]): Map<string, FileIndexRecord> {
    const out = new Map<string, FileIndexRecord>();
    if (absPaths.length === 0 || this.closed) return out;

    if (this.db !== undefined) {
      const stmt = this.db.prepare(
        "SELECT abs_path, mtime_ns, ctime_ns, ino, size, content_hash, hash_algo, last_seen_ts FROM file_index WHERE abs_path = ?",
      );
      for (const absPath of absPaths) {
        const row = stmt.get(absPath);
        if (row !== undefined) {
          out.set(absPath, {
            absPath: String(row["abs_path"]),
            mtimeNs: String(row["mtime_ns"]),
            ctimeNs: String(row["ctime_ns"]),
            ino: String(row["ino"]),
            size: Number(row["size"]),
            contentHash: String(row["content_hash"]),
            hashAlgo: String(row["hash_algo"]),
            lastSeenTs: Number(row["last_seen_ts"]),
          });
        }
      }
      return out;
    }

    for (const absPath of absPaths) {
      const rec = this.jsonState.fileIndex[absPath];
      if (rec !== undefined) out.set(absPath, rec);
    }
    return out;
  }

  public upsertFileIndexBatch(records: readonly FileIndexRecord[]): void {
    if (records.length === 0 || this.closed) return;
    this.writeCount += records.length;

    if (this.db !== undefined) {
      const stmt = this.db.prepare(
        "INSERT OR REPLACE INTO file_index(abs_path, mtime_ns, ctime_ns, ino, size, content_hash, hash_algo, last_seen_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      this.inTransaction(() => {
        for (const rec of records) {
          stmt.run(
            rec.absPath,
            rec.mtimeNs,
            rec.ctimeNs,
            rec.ino,
            rec.size,
            rec.contentHash,
            rec.hashAlgo,
            rec.lastSeenTs,
          );
        }
      });
      return;
    }

    for (const rec of records) {
      this.jsonState.fileIndex[rec.absPath] = rec;
    }
  }

  // --- Checker Metadata Cache (avoids importing heavy parsers like @babel/parser on warm hits!) ---

  public getCheckerMeta(cacheKey: string): string | undefined {
    if (this.closed) return undefined;
    const now = Date.now();

    if (this.db !== undefined) {
      const row = this.db
        .prepare("SELECT meta_json, last_hit_ts FROM checker_meta WHERE cache_key = ?")
        .get(cacheKey);
      if (row === undefined) return undefined;
      if (now - Number(row["last_hit_ts"]) > TOUCH_INTERVAL_MS) {
        this.db
          .prepare("UPDATE checker_meta SET last_hit_ts = ? WHERE cache_key = ?")
          .run(now, cacheKey);
        this.writeCount += 1;
      }
      return String(row["meta_json"]);
    }

    const entry = this.jsonState.checkerMeta[cacheKey];
    if (entry === undefined) return undefined;
    if (now - entry.lastHitTs > TOUCH_INTERVAL_MS) {
      this.jsonState.checkerMeta[cacheKey] = { ...entry, lastHitTs: now };
      this.writeCount += 1;
    }
    return entry.metaJson;
  }

  public setCheckerMeta(cacheKey: string, metaJson: string): void {
    if (this.closed) return;
    const now = Date.now();
    this.writeCount += 1;

    if (this.db !== undefined) {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO checker_meta(cache_key, meta_json, last_hit_ts) VALUES (?, ?, ?)",
        )
        .run(cacheKey, metaJson, now);
      return;
    }

    this.jsonState.checkerMeta[cacheKey] = { metaJson, lastHitTs: now };
  }

  // --- Layer 1: Engine-Level Unit Outcome Cache (0 Workers, 0 Writes on Warm Hit!) ---

  public getUnitOutcome(cacheKey: string): string | undefined {
    if (this.closed) return undefined;
    const now = Date.now();

    if (this.db !== undefined) {
      const row = this.db
        .prepare("SELECT outcome_json, last_hit_ts FROM unit_outcomes WHERE cache_key = ?")
        .get(cacheKey);
      if (row === undefined) return undefined;
      if (now - Number(row["last_hit_ts"]) > TOUCH_INTERVAL_MS) {
        this.db
          .prepare("UPDATE unit_outcomes SET last_hit_ts = ? WHERE cache_key = ?")
          .run(now, cacheKey);
        this.writeCount += 1;
      }
      return String(row["outcome_json"]);
    }

    const entry = this.jsonState.unitOutcomes[cacheKey];
    if (entry === undefined) return undefined;
    if (now - entry.lastHitTs > TOUCH_INTERVAL_MS) {
      this.jsonState.unitOutcomes[cacheKey] = { ...entry, lastHitTs: now };
      this.writeCount += 1;
    }
    return entry.outcomeJson;
  }

  public setUnitOutcome(
    cacheKey: string,
    checkerName: string,
    targetFingerprint: string,
    outcomeJson: string,
  ): void {
    if (this.closed) return;
    const now = Date.now();
    this.writeCount += 1;

    if (this.db !== undefined) {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO unit_outcomes(cache_key, checker_name, target_fingerprint, outcome_json, last_hit_ts) VALUES (?, ?, ?, ?, ?)",
        )
        .run(cacheKey, checkerName, targetFingerprint, outcomeJson, now);
      return;
    }

    this.jsonState.unitOutcomes[cacheKey] = {
      checkerName,
      targetFingerprint,
      outcomeJson,
      lastHitTs: now,
    };
  }

  // --- Layer 2: Multi-Version Content-Addressed Per-File Cache ---

  public getFileResultsBatch(
    scopeKey: string,
    files: ReadonlyArray<{ readonly relPath: string; readonly contentHash: string }>,
  ): Map<string, string> {
    const out = new Map<string, string>();
    if (files.length === 0 || this.closed) return out;
    const now = Date.now();

    if (this.db !== undefined) {
      const selectStmt = this.db.prepare(
        "SELECT outcome_json, last_hit_ts FROM file_results WHERE scope_key = ? AND rel_path = ? AND content_hash = ?",
      );
      const toTouch: Array<{ readonly relPath: string; readonly contentHash: string }> = [];
      for (const file of files) {
        const row = selectStmt.get(scopeKey, file.relPath, file.contentHash);
        if (row !== undefined) {
          out.set(file.relPath, String(row["outcome_json"]));
          if (now - Number(row["last_hit_ts"]) > TOUCH_INTERVAL_MS) {
            toTouch.push(file);
          }
        }
      }
      if (toTouch.length > 0) {
        const touchStmt = this.db.prepare(
          "UPDATE file_results SET last_hit_ts = ? WHERE scope_key = ? AND rel_path = ? AND content_hash = ?",
        );
        this.inTransaction(() => {
          for (const item of toTouch) {
            touchStmt.run(now, scopeKey, item.relPath, item.contentHash);
          }
        });
        this.writeCount += toTouch.length;
      }
      return out;
    }

    for (const file of files) {
      const key = `${scopeKey}\0${file.relPath}\0${file.contentHash}`;
      const entry = this.jsonState.fileResults[key];
      if (entry !== undefined) {
        out.set(file.relPath, entry.outcomeJson);
        if (now - entry.lastHitTs > TOUCH_INTERVAL_MS) {
          this.jsonState.fileResults[key] = { ...entry, lastHitTs: now };
          this.writeCount += 1;
        }
      }
    }
    return out;
  }

  public setFileResultsBatch(scopeKey: string, entries: readonly FileResultEntry[]): void {
    if (entries.length === 0 || this.closed) return;
    const now = Date.now();
    this.writeCount += entries.length;

    if (this.db !== undefined) {
      const stmt = this.db.prepare(
        "INSERT OR REPLACE INTO file_results(scope_key, rel_path, content_hash, outcome_json, last_hit_ts) VALUES (?, ?, ?, ?, ?)",
      );
      this.inTransaction(() => {
        for (const entry of entries) {
          stmt.run(scopeKey, entry.relPath, entry.contentHash, entry.outcomeJson, now);
        }
      });
      return;
    }

    for (const entry of entries) {
      const key = `${scopeKey}\0${entry.relPath}\0${entry.contentHash}`;
      this.jsonState.fileResults[key] = { outcomeJson: entry.outcomeJson, lastHitTs: now };
    }
  }

  // --- Layer 3: Unpoisoned Per-Item Checker KV Cache ---

  public getCheckerKv(scopeKey: string, itemKey: string): string | undefined {
    if (this.closed) return undefined;
    const now = Date.now();

    if (this.db !== undefined) {
      const row = this.db
        .prepare(
          "SELECT value_json, last_hit_ts FROM checker_kv WHERE scope_key = ? AND item_key = ?",
        )
        .get(scopeKey, itemKey);
      if (row === undefined) return undefined;
      if (now - Number(row["last_hit_ts"]) > TOUCH_INTERVAL_MS) {
        this.db
          .prepare("UPDATE checker_kv SET last_hit_ts = ? WHERE scope_key = ? AND item_key = ?")
          .run(now, scopeKey, itemKey);
        this.writeCount += 1;
      }
      return String(row["value_json"]);
    }

    const key = `${scopeKey}\0${itemKey}`;
    const entry = this.jsonState.checkerKv[key];
    if (entry === undefined) return undefined;
    if (now - entry.lastHitTs > TOUCH_INTERVAL_MS) {
      this.jsonState.checkerKv[key] = { ...entry, lastHitTs: now };
      this.writeCount += 1;
    }
    return entry.valueJson;
  }

  public getCheckerKvMany(scopeKey: string, itemKeys: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    if (itemKeys.length === 0 || this.closed) return out;
    for (const key of itemKeys) {
      const val = this.getCheckerKv(scopeKey, key);
      if (val !== undefined) out.set(key, val);
    }
    return out;
  }

  public setCheckerKvBatch(
    scopeKey: string,
    entries: ReadonlyArray<readonly [string, string]>,
  ): void {
    if (entries.length === 0 || this.closed) return;
    const now = Date.now();
    this.writeCount += entries.length;

    if (this.db !== undefined) {
      const stmt = this.db.prepare(
        "INSERT OR REPLACE INTO checker_kv(scope_key, item_key, value_json, last_hit_ts) VALUES (?, ?, ?, ?)",
      );
      this.inTransaction(() => {
        for (const [itemKey, valueJson] of entries) {
          stmt.run(scopeKey, itemKey, valueJson, now);
        }
      });
      return;
    }

    for (const [itemKey, valueJson] of entries) {
      this.jsonState.checkerKv[`${scopeKey}\0${itemKey}`] = { valueJson, lastHitTs: now };
    }
  }

  // --- Throttled LRU Maintenance (Includes file_index & checker_meta!) ---

  public pruneLru(force = false): void {
    if (this.closed) return;
    const now = Date.now();
    const cutoff = now - MAX_CACHE_AGE_MS;

    if (this.db !== undefined) {
      if (!force) {
        const lastRow = this.db.prepare("SELECT value FROM meta WHERE key = 'last_prune_ts'").get();
        const lastPrune = lastRow !== undefined ? Number(lastRow["value"]) : 0;
        if (Number.isFinite(lastPrune) && now - lastPrune < PRUNE_INTERVAL_MS) {
          return;
        }
      }

      this.inTransaction(() => {
        this.db?.prepare("DELETE FROM file_index WHERE last_seen_ts < ?").run(cutoff);
        this.db?.prepare("DELETE FROM checker_meta WHERE last_hit_ts < ?").run(cutoff);
        this.db?.prepare("DELETE FROM unit_outcomes WHERE last_hit_ts < ?").run(cutoff);
        this.db?.prepare("DELETE FROM file_results WHERE last_hit_ts < ?").run(cutoff);
        this.db?.prepare("DELETE FROM checker_kv WHERE last_hit_ts < ?").run(cutoff);

        this.db
          ?.prepare(
            "DELETE FROM file_index WHERE abs_path NOT IN (SELECT abs_path FROM file_index ORDER BY last_seen_ts DESC LIMIT ?)",
          )
          .run(MAX_FILE_INDEX);
        this.db
          ?.prepare(
            "DELETE FROM checker_meta WHERE cache_key NOT IN (SELECT cache_key FROM checker_meta ORDER BY last_hit_ts DESC LIMIT ?)",
          )
          .run(MAX_CHECKER_META);
        this.db
          ?.prepare(
            "DELETE FROM unit_outcomes WHERE cache_key NOT IN (SELECT cache_key FROM unit_outcomes ORDER BY last_hit_ts DESC LIMIT ?)",
          )
          .run(MAX_UNIT_OUTCOMES);
        this.db
          ?.prepare(
            "DELETE FROM file_results WHERE rowid NOT IN (SELECT rowid FROM file_results ORDER BY last_hit_ts DESC LIMIT ?)",
          )
          .run(MAX_FILE_RESULTS);
        this.db
          ?.prepare(
            "DELETE FROM checker_kv WHERE rowid NOT IN (SELECT rowid FROM checker_kv ORDER BY last_hit_ts DESC LIMIT ?)",
          )
          .run(MAX_CHECKER_KV);
        this.db
          ?.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('last_prune_ts', ?)")
          .run(String(now));
      });
      return;
    }

    if (!force && now - this.jsonState.lastPruneTs < PRUNE_INTERVAL_MS) return;

    const pruneRecord = <T>(
      map: Record<string, T>,
      getTs: (item: T) => number,
      limit: number,
    ): void => {
      const entries = Object.entries(map).filter(([, v]) => getTs(v) >= cutoff);
      if (entries.length <= limit && entries.length === Object.keys(map).length) return;
      entries.sort((a, b) => getTs(b[1]) - getTs(a[1]));
      const keep = new Set(entries.slice(0, limit).map(([k]) => k));
      for (const key of Object.keys(map)) {
        if (!keep.has(key)) {
          delete map[key];
          this.writeCount += 1;
        }
      }
    };

    pruneRecord(this.jsonState.fileIndex, (v) => v.lastSeenTs, MAX_FILE_INDEX);
    pruneRecord(this.jsonState.checkerMeta, (v) => v.lastHitTs, MAX_CHECKER_META);
    pruneRecord(this.jsonState.unitOutcomes, (v) => v.lastHitTs, MAX_UNIT_OUTCOMES);
    pruneRecord(this.jsonState.fileResults, (v) => v.lastHitTs, MAX_FILE_RESULTS);
    pruneRecord(this.jsonState.checkerKv, (v) => v.lastHitTs, MAX_CHECKER_KV);
    this.jsonState.lastPruneTs = now;
  }

  public async flush(): Promise<void> {
    if (this.closed || this.db !== undefined || this.writeCount === 0) return;
    const tmp = `${this.jsonPath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await mkdir(dirname(this.jsonPath), { recursive: true });
      await writeFile(tmp, JSON.stringify(this.jsonState), "utf8");
      await rename(tmp, this.jsonPath);
      this.writeCount = 0;
    } catch {
      await unlinkQuietly(tmp);
    }
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    try {
      // Zero-write fast close on read-only warm runs!
      if (this.writeCount > 0) {
        this.pruneLru(false);
        await this.flush();
        if (this.db !== undefined) {
          try {
            this.db.exec("PRAGMA wal_checkpoint(PASSIVE);");
          } catch {
            // Non-fatal checkpoint error.
          }
        }
      }
      if (this.db !== undefined) {
        this.db.close();
      }
    } finally {
      this.closed = true;
    }
  }

  private inTransaction(fn: () => void): void {
    if (this.db === undefined) {
      fn();
      return;
    }
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      fn();
      this.db.exec("COMMIT;");
    } catch (error) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure.
      }
      throw error;
    }
  }
}
