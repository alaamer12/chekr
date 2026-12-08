import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { isPlainObject, validateCheckerRuntime } from "../../contracts/index.ts";
import { missingDefaultExportError } from "../../errors/index.ts";
import {
  type AbsolutePath,
  type AnyCheckerDescriptor,
  type CheckerName,
  type CheckerTreeNode,
  type DocstringText,
  type LoadedChecker,
  type SourceHash,
  toAbsolutePath,
  toCheckerName,
  toDescriptionText,
  toDocstringText,
  toSourceHash,
} from "../../types/index.ts";
import { extractModuleDocstring } from "./docstring.ts";
import { isTypeScriptFile, type ModuleGraphFile, prepareImportableModuleUrl } from "./ts-loader.ts";

const STATIC_IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'](\.{1,2}\/[^"']+)["']/g;
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}

async function resolveLocalImport(
  fromFile: string,
  specifier: string,
): Promise<AbsolutePath | undefined> {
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
    if (await isFile(candidate)) return toAbsolutePath(candidate);
  }
  return undefined;
}

function localImports(source: string): readonly string[] {
  const staticMatches = [...source.matchAll(STATIC_IMPORT_PATTERN)]
    .map((match) => match[1])
    .filter((item): item is string => item !== undefined);
  const dynamicMatches = [...source.matchAll(DYNAMIC_IMPORT_PATTERN)]
    .map((match) => match[1])
    .filter((item): item is string => item !== undefined);
  return [...staticMatches, ...dynamicMatches];
}

export async function collectModuleGraph(
  entryFile: AbsolutePath,
): Promise<readonly ModuleGraphFile[]> {
  const files: ModuleGraphFile[] = [];
  const visited = new Set<string>();

  async function visit(file: AbsolutePath): Promise<void> {
    if (visited.has(file)) return;
    visited.add(file);
    const source = await readFile(file, "utf8");
    files.push({ file, source });

    for (const specifier of localImports(source)) {
      const imported = await resolveLocalImport(file, specifier);
      if (imported !== undefined) await visit(imported);
    }
  }

  await visit(entryFile);
  return files;
}

export function moduleGraphHash(
  entryFile: AbsolutePath,
  files: readonly ModuleGraphFile[],
): SourceHash {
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

  return toSourceHash(hash.digest("hex"));
}

async function resolveModuleFile(modulePath: string): Promise<AbsolutePath> {
  const candidates = [
    modulePath,
    ...(modulePath.endsWith(".js") ? [modulePath.replace(/\.js$/, ".ts")] : []),
    ...(modulePath.endsWith(".mjs") ? [modulePath.replace(/\.mjs$/, ".mts")] : []),
    `${modulePath}.ts`,
    `${modulePath}.mts`,
    join(modulePath, "index.js"),
    join(modulePath, "index.ts"),
    join(modulePath, "index.mts"),
  ];
  for (const candidate of candidates) {
    if (await isFile(candidate)) return toAbsolutePath(candidate);
  }
  const info = await stat(modulePath);
  if (info.isDirectory()) {
    return toAbsolutePath(join(modulePath, "index.js"));
  }
  return toAbsolutePath(modulePath);
}

function extractRawChildren(definition: AnyCheckerDescriptor): readonly AnyCheckerDescriptor[] {
  if (definition.children === undefined) return [];
  if (Array.isArray(definition.children)) return definition.children;
  if (isPlainObject(definition.children)) {
    return Object.values(definition.children) as AnyCheckerDescriptor[];
  }
  return [];
}

function buildCheckerTree(
  definition: AnyCheckerDescriptor,
  qualifiedName: CheckerName,
  moduleDoc: DocstringText | undefined,
  parentName?: CheckerName,
): CheckerTreeNode {
  const rawChildren = extractRawChildren(definition);
  const hasChildren = rawChildren.length > 0;
  const familyType = hasChildren ? (definition.familyType ?? "group") : undefined;
  const explicitDoc = definition.doc !== undefined ? toDocstringText(definition.doc) : undefined;
  const doc = explicitDoc ?? moduleDoc;

  const children = rawChildren.map((childDef) => {
    const localName = childDef.name.startsWith(`${qualifiedName}/`)
      ? childDef.name.slice(qualifiedName.length + 1)
      : childDef.name;
    const childQualifiedName = toCheckerName(`${qualifiedName}/${localName}`);
    return buildCheckerTree(childDef, childQualifiedName, undefined, qualifiedName);
  });

  const localName = toCheckerName(
    qualifiedName.includes("/")
      ? qualifiedName.slice(qualifiedName.lastIndexOf("/") + 1)
      : qualifiedName,
  );

  return {
    name: qualifiedName,
    localName,
    ...(parentName !== undefined ? { parent: parentName } : {}),
    description: toDescriptionText(definition.description),
    ...(doc !== undefined ? { doc } : {}),
    ...(familyType !== undefined ? { familyType } : {}),
    ...(definition.isolation !== undefined ? { isolation: definition.isolation } : {}),
    definition,
    children,
  };
}

export async function loadChecker(modulePath: string, cwd: AbsolutePath): Promise<LoadedChecker> {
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

  const loadedModule = (await import(href)) as { readonly default?: unknown };
  if (loadedModule.default === undefined) {
    throw missingDefaultExportError(modulePath);
  }

  const definition = validateCheckerRuntime(loadedModule.default, `Checker(${modulePath})`);
  const rootName = toCheckerName(definition.name);
  const tree = buildCheckerTree(definition, rootName, moduleDoc);

  return {
    definition,
    ...(tree.doc !== undefined ? { doc: tree.doc } : {}),
    tree,
    sourceHash,
    language: isTypeScriptFile(file) ? "ts" : "js",
  };
}
