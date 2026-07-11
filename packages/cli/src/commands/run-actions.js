import { rm } from "node:fs/promises";

export async function runPreActions(actions, cacheDir) {
  if (actions.clearCache) await rm(cacheDir, { recursive: true, force: true });
}
