import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig } from "../../contracts/define-config.js";
import { configLoadError, isChekrError } from "../../errors/index.js";
import { collectModuleGraph, moduleGraphHash } from "../checkers/load-checker.js";
import { prepareImportableModuleUrl } from "../checkers/ts-loader.js";

async function fileExists(path) {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
}

export async function loadConfig(cwd, configPath) {
  const root = resolve(cwd);
  const explicitPath = configPath !== undefined;

  let absolute;
  if (explicitPath) {
    absolute = resolve(root, configPath);
  } else {
    const jsConfig = resolve(root, "chekr.config.js");
    const tsConfig = resolve(root, "chekr.config.ts");
    if (await fileExists(jsConfig)) {
      absolute = jsConfig;
    } else if (await fileExists(tsConfig)) {
      absolute = tsConfig;
    } else {
      return { targets: {}, checkers: {} };
    }
  }

  let module;
  try {
    const graph = await collectModuleGraph(absolute);
    const sourceHash = moduleGraphHash(absolute, graph);
    const { href } = await prepareImportableModuleUrl({
      entryFile: absolute,
      graph,
      sourceHash,
      cwd: root,
    });
    module = await import(href);
  } catch (error) {
    if (isChekrError(error)) throw error;
    throw configLoadError(absolute, error);
  }

  if (!Object.hasOwn(module, "default")) {
    throw configLoadError(absolute, new Error("Config must have a default export"));
  }

  return defineConfig(module.default);
}
