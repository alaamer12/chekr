import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineChecker } from "../../contracts/index.js";

const STATIC_IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'](\.{1,2}\/[^"']+)["']/g;
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;

async function isFile(path) {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function resolveLocalImport(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier);
  for (const candidate of [base, `${base}.js`, `${base}.mjs`, join(base, "index.js")]) {
    if (await isFile(candidate)) return candidate;
  }
  return undefined;
}

function localImports(source) {
  return [
    ...[...source.matchAll(STATIC_IMPORT_PATTERN)].map((match) => match[1]),
    ...[...source.matchAll(DYNAMIC_IMPORT_PATTERN)].map((match) => match[1]),
  ];
}

async function collectModuleGraph(entryFile) {
  const files = [];
  const visited = new Set();

  async function visit(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const source = await readFile(file, "utf8");
    files.push({ file, source });

    for (const specifier of localImports(source)) {
      const imported = await resolveLocalImport(file, specifier);
      if (imported) await visit(imported);
    }
  }

  await visit(entryFile);
  return files;
}

function moduleGraphHash(entryFile, files) {
  const hash = createHash("sha256");
  const root = dirname(entryFile);
  const ordered = [...files].sort((left, right) => {
    const leftPath = relative(root, left.file);
    const rightPath = relative(root, right.file);
    if (leftPath < rightPath) return -1;
    if (leftPath > rightPath) return 1;
    return 0;
  });

  for (const file of ordered) {
    hash.update(relative(root, file.file));
    hash.update("\0");
    hash.update(file.source);
    hash.update("\0");
  }

  return hash.digest("hex");
}

async function resolveModuleFile(modulePath) {
  const info = await stat(modulePath);
  if (info.isDirectory()) return join(modulePath, "index.js");
  return modulePath;
}

export async function loadChecker(modulePath, cwd) {
  const absolute = resolve(cwd, modulePath);
  const file = await resolveModuleFile(absolute);
  const graph = await collectModuleGraph(file);
  const sourceHash = moduleGraphHash(file, graph);
  const url = pathToFileURL(file);
  url.searchParams.set("chekr", sourceHash);

  const module = await import(url.href);
  if (!module.default) {
    throw new Error(`Checker module ${modulePath} must default-export defineChecker(...)`);
  }

  return {
    definition: defineChecker(module.default),
    sourceHash,
  };
}
