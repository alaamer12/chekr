import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }

  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export interface CreateCheckerCacheOptions {
  readonly cwd: AbsolutePath;
  readonly checkerName: CheckerName;
  readonly checkerSourceHash: SourceHash;
  readonly params: ResolvedParameterBag;
  readonly targetName: TargetName;
  readonly targetFingerprint: TargetFingerprint;
  readonly version: PackageVersion;
  readonly onWarning?: (warning: ChekrWarning) => void;
}

export function createCheckerCache(options: CreateCheckerCacheOptions): CheckerCache {
  const {
    cwd,
    checkerName,
    checkerSourceHash,
    params,
    targetName,
    targetFingerprint,
    version,
    onWarning,
  } = options;

  const namespace = hash(
    stableStringify({
      version,
      checkerName,
      checkerSourceHash,
      params,
      targetName,
      targetFingerprint,
    }),
  );
  const root = join(cwd, ".chekr-cache", "v2", namespace);

  return {
    async get<TValue = unknown>(key: string): Promise<TValue | undefined> {
      try {
        const raw = await readFile(join(root, `${hash(key)}.json`), "utf8");
        return JSON.parse(raw) as TValue;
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

      const filePath = join(root, `${hash(key)}.json`);
      const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;

      try {
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(temporary, serialized, "utf8");
        await rename(temporary, filePath);
      } catch (error) {
        onWarning?.(cacheIoWarning(checkerName, "write", error));
      }
    },
  };
}
