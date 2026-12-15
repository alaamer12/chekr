import {
  type ParsedSuppressionResult,
  parseSuppressionDirectives,
} from "../../model/suppression-directives.ts";
import type { FileSnapshot, RunMemory } from "../../types/index.ts";

/**
 * Shared in-memory cache scoped to a single run (or worker execution batch).
 * Eliminates repeated work across checkers:
 * - Splits file lines ONCE per file instead of N times across N checkers.
 * - Parses `@chekr-ignore` directives ONCE per `(filePath, contentHash, marker)`.
 * - Memoizes shared parsed artifacts (ASTs, package.json, tsconfig, locale maps, compiled globs).
 */
export class RunMemoryCache implements RunMemory {
  private readonly values = new Map<string, unknown>();
  private readonly linesByHash = new Map<string, readonly string[]>();
  private readonly suppressionsByKey = new Map<string, ParsedSuppressionResult>();

  public memo<TValue>(key: string, compute: () => TValue): TValue {
    if (this.values.has(key)) {
      return this.values.get(key) as TValue;
    }
    const computed = compute();
    this.values.set(key, computed);
    return computed;
  }

  public async memoAsync<TValue>(key: string, compute: () => Promise<TValue>): Promise<TValue> {
    if (this.values.has(key)) {
      return (await this.values.get(key)) as TValue;
    }
    const pending = compute();
    this.values.set(key, pending);
    try {
      const resolved = await pending;
      this.values.set(key, resolved);
      return resolved;
    } catch (error) {
      this.values.delete(key);
      throw error;
    }
  }

  public getLines(file: FileSnapshot): readonly string[] {
    if (file.status !== "present") return [];
    const key = `${file.path}\0${file.contentHash}`;
    const cached = this.linesByHash.get(key);
    if (cached !== undefined) return cached;
    const lines = file.text.split(/\r?\n/);
    this.linesByHash.set(key, lines);
    return lines;
  }

  public getSuppressions(
    file: FileSnapshot,
    marker = "@chekr-ignore",
  ): ParsedSuppressionResult | undefined {
    if (file.status !== "present") return undefined;
    const key = `${marker}\0${file.path}\0${file.contentHash}`;
    const cached = this.suppressionsByKey.get(key);
    if (cached !== undefined) return cached;
    const parsed = parseSuppressionDirectives(file.text, file.path, marker);
    this.suppressionsByKey.set(key, parsed);
    return parsed;
  }

  public clear(): void {
    this.values.clear();
    this.linesByHash.clear();
    this.suppressionsByKey.clear();
  }
}
