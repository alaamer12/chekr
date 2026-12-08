import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { validateConfigRuntime } from "../../contracts/define-config.ts";
import { configLoadError, isChekrError } from "../../errors/index.ts";
import { type AbsolutePath, type ChekrConfig, toAbsolutePath } from "../../types/index.ts";
import { collectModuleGraph, moduleGraphHash } from "../checkers/load-checker.ts";
import { prepareImportableModuleUrl } from "../checkers/ts-loader.ts";

async function fileExists(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return false;
    throw error;
  }
}

export async function loadConfig(cwd: string, configPath?: string): Promise<ChekrConfig> {
  const root = toAbsolutePath(resolve(cwd));
  const explicitPath = configPath !== undefined;

  let absolute: AbsolutePath;
  if (explicitPath) {
    absolute = toAbsolutePath(resolve(root, configPath));
  } else {
    const jsConfig = resolve(root, "chekr.config.js");
    const tsConfig = resolve(root, "chekr.config.ts");
    if (await fileExists(jsConfig)) {
      absolute = toAbsolutePath(jsConfig);
    } else if (await fileExists(tsConfig)) {
      absolute = toAbsolutePath(tsConfig);
    } else {
      return { targets: {}, checkers: {} };
    }
  }

  let loadedModule: { readonly default?: unknown };
  try {
    const graph = await collectModuleGraph(absolute);
    const sourceHash = moduleGraphHash(absolute, graph);
    const { href } = await prepareImportableModuleUrl({
      entryFile: absolute,
      graph,
      sourceHash,
      cwd: root,
    });
    loadedModule = (await import(href)) as { readonly default?: unknown };
  } catch (error) {
    if (isChekrError(error)) throw error;
    throw configLoadError(absolute, error);
  }

  if (!Object.hasOwn(loadedModule, "default")) {
    throw configLoadError(absolute, new Error("Config must have a default export"));
  }

  return validateConfigRuntime(loadedModule.default);
}
