import { mkdir } from "node:fs/promises";
import path from "node:path";
import { cliToConfigPatch } from "../argv/cli-to-config-patch.js";
import { run } from "../lib/core/engine.js";
import { toAbsolute } from "../lib/helpers/index.js";
import { resolveCacheDir } from "./resolve-cache-dir.js";
import { runPreActions } from "./run-actions.js";
import { acquireWorkspaceLock } from "./workspace-lock.js";

/**
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {{ logger?: import("../cli/logger.js").Logger }} [context]
 */
export async function runCommand(flags, positionals, cwd, context = {}) {
  const { patch, actions } = cliToConfigPatch(flags, positionals);

  const cacheDir = await resolveCacheDir(patch, cwd);
  const cacheDirAbs = toAbsolute(cacheDir, cwd);
  await mkdir(cacheDirAbs, { recursive: true });
  const lockPath = path.join(cacheDirAbs, ".chekr.lock");
  const releaseLock = await acquireWorkspaceLock(lockPath, {
    onInterrupt: () => context.logger?.warn("Run interrupted; workspace lock released."),
  });

  try {
    await runPreActions(actions, cacheDirAbs);

    const result = await run({ ...patch, cwd, logger: context.logger });

    const reportFile = patch.reportFile;
    const _hasJsonReport = typeof reportFile === "string" && reportFile.endsWith(".json");

    return result;
  } finally {
    releaseLock();
  }
}
