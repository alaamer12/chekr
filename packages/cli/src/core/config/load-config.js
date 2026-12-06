import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig } from "../../contracts/define-config.js";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

async function defaultConfigExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
}

export async function loadConfig(cwd, configPath) {
  const root = resolve(cwd);
  const explicitPath = configPath !== undefined;
  const absolute = resolve(root, configPath ?? "chekr.config.js");

  if (!explicitPath && !(await defaultConfigExists(absolute))) {
    return { targets: {}, checkers: {} };
  }

  let module;
  try {
    module = await import(pathToFileURL(absolute).href);
  } catch (error) {
    throw new Error(`Failed to load config at ${absolute}: ${errorMessage(error)}`, {
      cause: error,
    });
  }

  if (!Object.hasOwn(module, "default")) {
    throw new Error(`Config at ${absolute} must have a default export`);
  }

  return defineConfig(module.default);
}
