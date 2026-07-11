import { mkdir } from "node:fs/promises";
import path from "node:path";
import { cliToConfigPatch } from "../argv/cli-to-config-patch.js";
import { run } from "../lib/core/engine.js";
import { toAbsolute } from "../lib/helpers/index.js";
import { acquireWorkspaceLock } from "./workspace-lock.js";
import { resolveCacheDir } from "./resolve-cache-dir.js";
import { runPreActions } from "./run-actions.js";

/**
 * @param {Record<string, string | boolean>} flags
 * @param {string[]} positionals
 * @param {string} cwd
 */
export async function runCommand(flags, positionals, cwd) {
  const knownCommands = new Set(["prune", "fix", "list", "validate", "init", "install", "publish"]);
  if (positionals.length > 0 && knownCommands.has(positionals[0])) {
    const subcmd = positionals[0];
    const rest = positionals.slice(1).join(" ");
    throw new Error(
      `\n❌ Wrong invocation: "chekr run ${positionals.join(" ")}"\n` +
      `   "${subcmd}" is a chekr subcommand, not a step filter.\n` +
      `   Did you mean: chekr ${subcmd}${rest ? " " + rest : ""}\n`
    );
  }

  const { patch, actions } = cliToConfigPatch(flags, positionals);

  const cacheDir = await resolveCacheDir(patch, cwd);
  const cacheDirAbs = toAbsolute(cacheDir, cwd);
  await mkdir(cacheDirAbs, { recursive: true });
  const lockPath = path.join(cacheDirAbs, ".chekr.lock");
  const releaseLock = await acquireWorkspaceLock(lockPath);

  try {
    await runPreActions(actions, cacheDirAbs);

    const result = await run({ ...patch, cwd });

    const reportFile = patch.reportFile;
    const hasJsonReport = typeof reportFile === "string" && reportFile.endsWith(".json");

    return result;
  } finally {
    releaseLock();
  }
}
