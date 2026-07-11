import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { cliToConfigPatch } from "../argv/cli-to-config-patch.js";
import { ENGINE_DEFAULTS, loadConfig, resolveConfig } from "../lib/core/engine.js";
import { loadChecks, resolveStepOrder } from "../lib/core/loader.js";
import { resolveStepSelector, toAbsolute } from "../lib/helpers/index.js";
import { fail, pass, warn } from "../lib/utils/index.js";

/**
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 * @param {{ logger?: import("../cli/logger.js").Logger }} [context]
 */
export async function pruneCommand(flags, positionals, cwd, context = {}) {
  const logger = context.logger;
  const target = positionals[0];
  if (!target) {
    logger?.error(fail("Error: Missing target for prune command."));
    logger?.error('Usage: chekr prune <step-number | check-id | "all">');
    return { passed: false };
  }

  const { patch } = cliToConfigPatch(flags, positionals);

  let cacheDir = ENGINE_DEFAULTS.cacheDir;
  let fileConfig = null;
  try {
    fileConfig = patch.configPath
      ? await loadConfig(/** @type {string} */ (patch.configPath), cwd)
      : await loadConfig(undefined, cwd);
    const resolved = resolveConfig(fileConfig, patch, { cwd });
    cacheDir = /** @type {string} */ (resolved.cacheDir);
  } catch {
    // use default cache dir
  }

  const absoluteCacheDir = toAbsolute(cacheDir, cwd);

  if (target === "all") {
    try {
      await rm(absoluteCacheDir, { recursive: true, force: true });
      logger?.info(pass(`Cache directory cleared: ${cacheDir}`));
      return { passed: true };
    } catch (err) {
      logger?.error(fail(`Failed to clear cache directory: ${err.message}`));
      return { passed: false };
    }
  }

  // Resolve the target (id | name | number) to a canonical check id.
  let targetCheckId = target;
  if (fileConfig) {
    const resolvedConfig = resolveConfig(fileConfig, patch, { cwd });
    const checksDir = /** @type {string} */ (resolvedConfig.checksDir ?? "./.chekr/checks");
    try {
      const checks = await loadChecks(checksDir, cwd, logger);
      const ordered = resolveStepOrder(checks, resolvedConfig);
      const resolvedId = resolveStepSelector(target, ordered);
      if (resolvedId) {
        targetCheckId = resolvedId;
      } else if (!ordered.some((c) => c.id === target)) {
        logger?.error(fail(`Error: No active check found for selector "${target}".`));
        return { passed: false };
      }
    } catch (err) {
      logger?.error(fail(`Failed to load checks to resolve selector: ${err.message}`));
      return { passed: false };
    }
  }

  // Iterate over all folders in cacheDir and delete the targetCheckId.json
  let deletedCount = 0;
  try {
    const cacheDirs = await readdir(absoluteCacheDir, { withFileTypes: true });
    for (const dirent of cacheDirs) {
      if (dirent.isDirectory()) {
        const stepCachePath = join(absoluteCacheDir, dirent.name, "steps", `${targetCheckId}.json`);
        try {
          await rm(stepCachePath, { force: true });
          deletedCount++;
        } catch {
          // file doesn't exist, skip
        }
      }
    }
  } catch (err) {
    if (err.code === "ENOENT") {
      logger?.info(warn("Cache directory does not exist, nothing to prune."));
      return { passed: true };
    }
    logger?.error(fail(`Failed to read cache directory: ${err.message}`));
    return { passed: false };
  }

  if (deletedCount > 0) {
    logger?.info(
      pass(`Pruned cache for check "${targetCheckId}" across ${deletedCount} cache folders.`),
    );
  } else {
    logger?.info(warn(`No cache files found for check "${targetCheckId}".`));
  }

  return { passed: true };
}
