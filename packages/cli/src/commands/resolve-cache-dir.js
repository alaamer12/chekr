import { ENGINE_DEFAULTS, loadConfig, resolveConfig } from "../lib/core/engine.js";

export async function resolveCacheDir(patch, cwd) {
  try {
    const fileConfig = patch.configPath
      ? await loadConfig(patch.configPath, cwd)
      : await loadConfig(undefined, cwd);
    const resolved = resolveConfig(fileConfig, patch, { cwd });
    return resolved.cacheDir ?? ENGINE_DEFAULTS.cacheDir;
  } catch {
    return ENGINE_DEFAULTS.cacheDir;
  }
}
