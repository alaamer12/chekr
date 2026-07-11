import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { cliToConfigPatch } from "../argv/cli-to-config-patch.js";
import { logger as defaultLogger } from "../cli/logger.js";
import { loadConfig, resolveConfig } from "../lib/core/engine.js";
import { deriveCheckExport, deriveFixExport, toAbsolute } from "../lib/helpers/index.js";

/**
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 */
export async function validateCommand(flags, positionals, cwd, context = {}) {
  const { patch } = cliToConfigPatch(flags, positionals);

  let fileConfig = {};
  try {
    fileConfig = patch.configPath
      ? await loadConfig(/** @type {string} */ (patch.configPath), cwd)
      : await loadConfig(undefined, cwd);
  } catch {
    fileConfig = {};
  }

  const config = resolveConfig(fileConfig, patch, { cwd });
  const checksDir = /** @type {string} */ (config.checksDir);
  const fixesDir = /** @type {string} */ (config.fixesDir);

  let fail = 0;

  fail += await validateDir(
    toAbsolute(checksDir, cwd),
    "check_",
    deriveCheckExport,
    context.logger,
  );

  fail += await validateDir(toAbsolute(fixesDir, cwd), "fix_", deriveFixExport, context.logger);

  return { passed: fail === 0 };
}

/**
 * @param {string} dir
 * @param {string} prefix
 * @param {(filename: string) => string} deriveExport
 * @param {{ info?: (...values: unknown[]) => void }} [logger]
 * @returns {Promise<number>}
 */
async function validateDir(dir, prefix, deriveExport, logger = defaultLogger) {
  let entries = [];
  try {
    entries = await readdir(dir);
  } catch {
    return 0;
  }

  let fail = 0;

  for (const filename of entries.sort()) {
    if (!filename.endsWith(".js")) continue;

    if (!filename.startsWith(prefix)) {
      logger.info?.(`❌ ${filename} — filename must start with "${prefix}"`);
      fail++;
      continue;
    }

    const filePath = path.join(dir, filename);
    let mod;
    try {
      mod = await import(pathToFileURL(filePath).href);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.info?.(`❌ ${filename} — failed to load: ${message}`);
      fail++;
      continue;
    }

    const exportName = deriveExport(filename);
    const fn = mod[exportName];
    const fnPrefix = prefix === "check_" ? "check" : "fix";

    if (typeof fn !== "function") {
      logger.info?.(`❌ ${filename} — no exported function ${exportName}(source, filePath)`);
      fail++;
      continue;
    }

    const fnExports = Object.keys(mod).filter(
      (k) =>
        k.startsWith(fnPrefix) &&
        typeof mod[k] === "function" &&
        !k.endsWith("Repo") &&
        !k.endsWith("File"),
    );

    if (fnExports.length > 1 && prefix === "check_") {
      logger.info?.(
        `❌ ${filename} — exports ${fnExports.length} check functions: ${fnExports.join(", ")}`,
      );
      fail++;
      continue;
    }

    logger.info?.(`✅ ${filename} — exports ${exportName}(source, filePath)`);
  }

  return fail;
}
