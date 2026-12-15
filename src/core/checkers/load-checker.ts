import { readFile, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isPlainObject, validateCheckerRuntime } from "../../contracts/index.ts";
import { missingDefaultExportError } from "../../errors/index.ts";
import {
  type AbsolutePath,
  type AnyCheckerDescriptor,
  type CheckerLanguage,
  type CheckerName,
  type CheckerScope,
  type CheckerTreeNode,
  type DescriptionText,
  type DocstringText,
  type FamilyType,
  type IsolationMode,
  type LoadedChecker,
  type ParameterDefinitionMap,
  type SourceHash,
  toAbsolutePath,
  toCheckerName,
  toDescriptionText,
  toDocstringText,
  toSourceHash,
} from "../../types/index.ts";
import type { ChekrIndexStore } from "../cache/sqlite-store.ts";
import { hashString } from "../hash/fast-hash.ts";
import { extractModuleDocstring } from "./docstring.ts";
import { isTypeScriptFile, type ModuleGraphFile, prepareImportableModuleUrl } from "./ts-loader.ts";

const STATIC_IMPORT_PATTERN =
  /\b(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'](\.{1,2}\/[^"']+)["']/g;
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;
const CHECKER_META_SCHEMA = 1;

const loadedByHrefCache = new Map<string, Promise<AnyCheckerDescriptor>>();

interface GraphFileStat {
  readonly file: string;
  readonly mtimeNs: string;
  readonly ctimeNs: string;
  readonly ino: string;
  readonly size: number;
}

interface SerializedCheckerTreeNode {
  readonly name: CheckerName;
  readonly localName: CheckerName;
  readonly parent?: CheckerName;
  readonly description: DescriptionText;
  readonly doc?: DocstringText;
  readonly familyType?: FamilyType;
  readonly isolation?: IsolationMode;
  readonly scope?: CheckerScope;
  readonly cache?: boolean;
  readonly hasRun: boolean;
  readonly parameters?: ParameterDefinitionMap;
  readonly children: readonly SerializedCheckerTreeNode[];
}

interface CachedCheckerMeta {
  readonly schema: number;
  readonly entryFile: string;
  readonly sourceHash: SourceHash;
  readonly language: CheckerLanguage;
  readonly compiledHref: string;
  readonly transpiled: boolean;
  readonly doc?: DocstringText;
  readonly hasCustomValidator: boolean;
  readonly graphFiles: readonly GraphFileStat[];
  readonly tree: SerializedCheckerTreeNode;
}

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
  const root = dirname(entryFile);
  const ordered = [...files].sort((left, right) => {
    const leftPath = relative(root, left.file);
    const rightPath = relative(root, right.file);
    if (leftPath < rightPath) return -1;
    if (leftPath > rightPath) return 1;
    return 0;
  });

  const parts: string[] = [];
  for (const file of ordered) {
    parts.push(relative(root, file.file), "\0", file.source, "\0");
  }

  return toSourceHash(hashString(parts.join("")));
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
    ...(definition.scope !== undefined ? { scope: definition.scope } : {}),
    ...(definition.cache !== undefined ? { cache: definition.cache } : {}),
    definition,
    children,
  };
}

function treeHasCustomValidator(node: CheckerTreeNode): boolean {
  const params = node.definition.parameters;
  if (params !== undefined) {
    for (const def of Object.values(params)) {
      if (typeof def.validate === "function") return true;
    }
  }
  return node.children.some(treeHasCustomValidator);
}

function serializeTreeNode(node: CheckerTreeNode): SerializedCheckerTreeNode {
  return {
    name: node.name,
    localName: node.localName,
    ...(node.parent !== undefined ? { parent: node.parent } : {}),
    description: node.description,
    ...(node.doc !== undefined ? { doc: node.doc } : {}),
    ...(node.familyType !== undefined ? { familyType: node.familyType } : {}),
    ...(node.isolation !== undefined ? { isolation: node.isolation } : {}),
    ...(node.scope !== undefined ? { scope: node.scope } : {}),
    ...(node.cache !== undefined ? { cache: node.cache } : {}),
    hasRun: typeof node.definition.run === "function",
    ...(node.definition.parameters !== undefined
      ? { parameters: node.definition.parameters }
      : {}),
    children: node.children.map(serializeTreeNode),
  };
}

function lazyRunMarker(): never {
  throw new Error(
    "Internal error: lazy metadata stub run() cannot be invoked directly; use importCompiledCheckerDefinition.",
  );
}

function hydrateStubTreeNode(node: SerializedCheckerTreeNode): CheckerTreeNode {
  const children = node.children.map(hydrateStubTreeNode);
  const stubDef: AnyCheckerDescriptor = {
    name: node.name,
    description: node.description,
    ...(node.doc !== undefined ? { doc: node.doc } : {}),
    ...(node.familyType !== undefined ? { familyType: node.familyType } : {}),
    ...(node.isolation !== undefined ? { isolation: node.isolation } : {}),
    ...(node.scope !== undefined ? { scope: node.scope } : {}),
    ...(node.cache !== undefined ? { cache: node.cache } : {}),
    ...(node.parameters !== undefined ? { parameters: node.parameters } : {}),
    ...(node.hasRun ? { run: lazyRunMarker } : {}),
    ...(children.length > 0 ? { children: children.map((c) => c.definition) } : {}),
  };
  return {
    name: node.name,
    localName: node.localName,
    ...(node.parent !== undefined ? { parent: node.parent } : {}),
    description: node.description,
    ...(node.doc !== undefined ? { doc: node.doc } : {}),
    ...(node.familyType !== undefined ? { familyType: node.familyType } : {}),
    ...(node.isolation !== undefined ? { isolation: node.isolation } : {}),
    ...(node.scope !== undefined ? { scope: node.scope } : {}),
    ...(node.cache !== undefined ? { cache: node.cache } : {}),
    definition: stubDef,
    children,
  };
}

async function statGraphFiles(graph: readonly ModuleGraphFile[]): Promise<readonly GraphFileStat[]> {
  return Promise.all(
    graph.map(async (entry): Promise<GraphFileStat> => {
      const info = await stat(entry.file, { bigint: true });
      return {
        file: entry.file,
        mtimeNs: info.mtimeNs.toString(),
        ctimeNs: info.ctimeNs.toString(),
        ino: info.ino.toString(),
        size: Number(info.size),
      };
    }),
  );
}

async function verifyCachedCheckerMeta(meta: CachedCheckerMeta): Promise<boolean> {
  if (meta.schema !== CHECKER_META_SCHEMA || meta.hasCustomValidator) return false;
  if (meta.graphFiles.length === 0) return false;

  const checks = await Promise.all(
    meta.graphFiles.map(async (gf): Promise<boolean> => {
      try {
        const info = await stat(gf.file, { bigint: true });
        return (
          info.mtimeNs.toString() === gf.mtimeNs &&
          info.ctimeNs.toString() === gf.ctimeNs &&
          info.ino.toString() === gf.ino &&
          Number(info.size) === gf.size
        );
      } catch {
        return false;
      }
    }),
  );
  if (!checks.every(Boolean)) return false;

  if (meta.transpiled) {
    try {
      const compiledPath = fileURLToPath(new URL(meta.compiledHref));
      const info = await stat(compiledPath);
      return info.isFile();
    } catch {
      return false;
    }
  }
  return true;
}

export async function importCompiledCheckerDefinition(
  compiledHref: string,
  moduleLabel: string,
): Promise<AnyCheckerDescriptor> {
  const cached = loadedByHrefCache.get(compiledHref);
  if (cached !== undefined) return cached;

  const pending = (async (): Promise<AnyCheckerDescriptor> => {
    const loadedModule = (await import(compiledHref)) as { readonly default?: unknown };
    if (loadedModule.default === undefined) {
      throw missingDefaultExportError(moduleLabel);
    }
    return validateCheckerRuntime(loadedModule.default, `Checker(${moduleLabel})`);
  })();

  loadedByHrefCache.set(compiledHref, pending);
  try {
    return await pending;
  } catch (error) {
    loadedByHrefCache.delete(compiledHref);
    throw error;
  }
}

export interface LoadCheckerOptions {
  readonly store?: ChekrIndexStore;
  readonly envFingerprint?: string;
  /**
   * When true (used by `engine.ts` `run()`), returns stat-verified metadata from
   * SQLite WITHOUT executing `import()` on the Main Thread — avoiding loading heavy
   * dependencies like `@babel/parser` on warm cache hits!
   */
  readonly lazyMeta?: boolean;
}

export async function loadChecker(
  modulePath: string,
  cwd: AbsolutePath,
  options: LoadCheckerOptions = {},
): Promise<LoadedChecker> {
  const { store, envFingerprint = "", lazyMeta = false } = options;
  const metaCacheKey =
    store !== undefined ? hashString(`${cwd}\0${modulePath}\0${envFingerprint}`) : undefined;

  // Fast Path: Stat-verified checker metadata from SQLite (0 file reads, 0 transpile, 0 import()!)
  if (lazyMeta && store !== undefined && metaCacheKey !== undefined) {
    const rawMeta = store.getCheckerMeta(metaCacheKey);
    if (rawMeta !== undefined) {
      try {
        const parsed = JSON.parse(rawMeta) as CachedCheckerMeta;
        if (await verifyCachedCheckerMeta(parsed)) {
          const tree = hydrateStubTreeNode(parsed.tree);
          return {
            definition: tree.definition,
            ...(parsed.doc !== undefined ? { doc: parsed.doc } : {}),
            tree,
            sourceHash: parsed.sourceHash,
            language: parsed.language,
            compiledHref: parsed.compiledHref,
          };
        }
      } catch {
        // Invalid cached meta; fall through to full load.
      }
    }
  }

  const absolute = resolve(cwd, modulePath);
  const file = await resolveModuleFile(absolute);
  const graph = await collectModuleGraph(file);
  const entrySource = graph.find((entry) => entry.file === file)?.source ?? "";
  const moduleDoc = extractModuleDocstring(entrySource);
  const sourceHash = moduleGraphHash(file, graph);
  const { href, transpiled } = await prepareImportableModuleUrl({
    entryFile: file,
    graph,
    sourceHash,
    cwd,
  });

  const definition = await importCompiledCheckerDefinition(href, modulePath);
  const rootName = toCheckerName(definition.name);
  const tree = buildCheckerTree(definition, rootName, moduleDoc);
  const language: CheckerLanguage = isTypeScriptFile(file) ? "ts" : "js";

  // Persist serializable checker metadata for future zero-import warm runs
  if (store !== undefined && metaCacheKey !== undefined) {
    try {
      const hasCustomValidator = treeHasCustomValidator(tree);
      if (!hasCustomValidator) {
        const graphFiles = await statGraphFiles(graph);
        const record: CachedCheckerMeta = {
          schema: CHECKER_META_SCHEMA,
          entryFile: file,
          sourceHash,
          language,
          compiledHref: href,
          transpiled,
          ...(tree.doc !== undefined ? { doc: tree.doc } : {}),
          hasCustomValidator: false,
          graphFiles,
          tree: serializeTreeNode(tree),
        };
        store.setCheckerMeta(metaCacheKey, JSON.stringify(record));
      }
    } catch {
      // Non-fatal metadata cache write error.
    }
  }

  return {
    definition,
    ...(tree.doc !== undefined ? { doc: tree.doc } : {}),
    tree,
    sourceHash,
    language,
    compiledHref: href,
  };
}
