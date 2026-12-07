import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { defineChecker } from "../../contracts/index.js";
import { isPlainObject } from "../../contracts/parameters.js";
import { missingDefaultExportError } from "../../errors/index.js";
import { extractModuleDocstring } from "./docstring.js";
import { isTypeScriptFile, prepareImportableModuleUrl } from "./ts-loader.js";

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
  const candidates = [
    base,
    ...(base.endsWith(".js") ? [base.replace(/\.js$/, ".ts")] : []),
    ...(base.endsWith(".mjs") ? [base.replace(/\.mjs$/, ".mts")] : []),
    `${base}.js`,
    `${base}.mjs`,
    `${base}.ts`,
    `${base}.mts`,
    join(base, "index.js"),
    join(base, "index.ts"),
  ];
  for (const candidate of candidates) {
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

export async function collectModuleGraph(entryFile) {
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

export function moduleGraphHash(entryFile, files) {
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
  if (info.isDirectory()) {
    const jsEntry = join(modulePath, "index.js");
    if (await isFile(jsEntry)) return jsEntry;
    const tsEntry = join(modulePath, "index.ts");
    if (await isFile(tsEntry)) return tsEntry;
    return jsEntry;
  }
  return modulePath;
}

function extractRawChildren(definition) {
  if (!definition.children) return [];
  if (Array.isArray(definition.children)) return definition.children;
  if (isPlainObject(definition.children)) return Object.values(definition.children);
  return [];
}

function buildCheckerTree(definition, qualifiedName, moduleDoc, parentName = undefined) {
  const rawChildren = extractRawChildren(definition);
  const hasChildren = rawChildren.length > 0;
  const familyType = hasChildren ? (definition.familyType ?? "group") : undefined;
  const explicitDoc = definition.doc !== undefined ? definition.doc.trim() || undefined : undefined;
  const doc = explicitDoc ?? moduleDoc;

  const children = rawChildren.map((childDef) => {
    const localName = childDef.name.startsWith(`${qualifiedName}/`)
      ? childDef.name.slice(qualifiedName.length + 1)
      : childDef.name;
    const childQualifiedName = `${qualifiedName}/${localName}`;
    return buildCheckerTree(childDef, childQualifiedName, undefined, qualifiedName);
  });

  return {
    name: qualifiedName,
    localName: qualifiedName.includes("/")
      ? qualifiedName.slice(qualifiedName.lastIndexOf("/") + 1)
      : qualifiedName,
    parent: parentName,
    description: definition.description,
    doc,
    familyType,
    isolation: definition.isolation,
    definition,
    children,
  };
}

export async function loadChecker(modulePath, cwd) {
  const absolute = resolve(cwd, modulePath);
  const file = await resolveModuleFile(absolute);
  const graph = await collectModuleGraph(file);
  const entrySource = graph.find((entry) => entry.file === file)?.source ?? "";
  const moduleDoc = extractModuleDocstring(entrySource);
  const sourceHash = moduleGraphHash(file, graph);
  const { href } = await prepareImportableModuleUrl({
    entryFile: file,
    graph,
    sourceHash,
    cwd,
  });

  const module = await import(href);
  if (!module.default) {
    throw missingDefaultExportError(modulePath);
  }

  const definition = defineChecker(module.default);
  const tree = buildCheckerTree(definition, definition.name, moduleDoc);

  return {
    definition,
    doc: tree.doc,
    tree,
    sourceHash,
    language: isTypeScriptFile(file) ? "ts" : "js",
  };
}
