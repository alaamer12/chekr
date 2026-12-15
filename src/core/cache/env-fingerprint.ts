import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { hashString } from "../hash/fast-hash.ts";

const LOCKFILE_CANDIDATES: readonly string[] = [
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "package.json",
];

const MAX_ASCENT = 5;

async function statSignature(filePath: string): Promise<string | undefined> {
  try {
    const info = await stat(filePath, { bigint: true });
    if (!info.isFile()) return undefined;
    return `${filePath}\0${info.mtimeNs.toString()}\0${info.ctimeNs.toString()}\0${info.size.toString()}`;
  } catch {
    return undefined;
  }
}

/**
 * Compute a lightweight (<0.5ms) stat-only fingerprint of the nearest lockfile
 * and `package.json` so upgrading any bare-specifier dependency (e.g. `@babel/parser`)
 * automatically invalidates checker caches without reading node_modules.
 */
export async function computeEnvDepsFingerprint(cwd: string): Promise<string> {
  const parts: string[] = [process.version];
  let current = resolve(cwd);

  for (let depth = 0; depth <= MAX_ASCENT; depth += 1) {
    const results = await Promise.all(
      LOCKFILE_CANDIDATES.map((name) => statSignature(join(current, name))),
    );
    let foundLockfile = false;
    for (let i = 0; i < LOCKFILE_CANDIDATES.length; i += 1) {
      const sig = results[i];
      if (sig !== undefined) {
        parts.push(sig);
        if (LOCKFILE_CANDIDATES[i] !== "package.json") {
          foundLockfile = true;
        }
      }
    }
    if (foundLockfile) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return hashString(parts.join("\n"));
}
