import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { cacheIoWarning } from "../../errors/index.js";

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }

  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function createCheckerCache({
  cwd,
  checkerName,
  checkerSourceHash,
  params,
  targetName,
  targetFingerprint,
  version,
  onWarning,
}) {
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
    async get(key) {
      try {
        const raw = await readFile(join(root, `${hash(key)}.json`), "utf8");
        return JSON.parse(raw);
      } catch (error) {
        if (error && error.code !== "ENOENT") {
          onWarning?.(cacheIoWarning(checkerName, "read", error));
        }
        return undefined;
      }
    },

    async set(key, value) {
      const serialized = JSON.stringify(value);
      if (serialized === undefined) return;

      const path = join(root, `${hash(key)}.json`);
      const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;

      try {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(temporary, serialized, "utf8");
        await rename(temporary, path);
      } catch (error) {
        onWarning?.(cacheIoWarning(checkerName, "write", error));
      }
    },
  };
}
