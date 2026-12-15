import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import * as nodeModule from "node:module";
import { dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isChekrError, tsTranspileError, tsUnsupportedSyntaxError } from "../../errors/index.ts";
import type { AbsolutePath, SourceHash } from "../../types/index.ts";
import { hashString } from "../hash/fast-hash.ts";

const TS_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".mts", ".cts"]);
const COMPILE_MANIFEST_VERSION = 2;

export interface ModuleGraphFile {
  readonly file: AbsolutePath;
  readonly source: string;
}

export interface PreparedModuleUrl {
  readonly href: string;
  readonly transpiled: boolean;
}

const inFlightPrepares = new Map<string, Promise<PreparedModuleUrl>>();

export function isTypeScriptFile(filePath: string): boolean {
  return TS_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export function isBunRuntime(): boolean {
  return (
    typeof process !== "undefined" &&
    Boolean((process.versions as Readonly<Record<string, string | undefined>>)["bun"])
  );
}

interface NodeModuleWithStrip {
  readonly stripTypeScriptTypes?: (
    code: string,
    options?: { readonly mode?: "strip" | "transform"; readonly sourceUrl?: string },
  ) => string;
}

export function hasNativeStripTypeScriptTypes(): boolean {
  return typeof (nodeModule as unknown as NodeModuleWithStrip).stripTypeScriptTypes === "function";
}

function stripNonCodeRanges(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      if (i < source.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += " ";
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          out += " ";
          i += 1;
          break;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function detectNonErasableSyntax(source: string, filePath: string): void {
  const codeOnly = stripNonCodeRanges(source);
  if (/\b(?:const\s+)?enum\s+[A-Za-z_$]/.test(codeOnly)) {
    throw tsUnsupportedSyntaxError(filePath, "enum declaration");
  }
  if (/\bnamespace\s+[A-Za-z_$]/.test(codeOnly)) {
    throw tsUnsupportedSyntaxError(filePath, "namespace declaration");
  }
  if (
    /\bconstructor\s*\([^)]*\b(?:public|private|protected|readonly)\s+[A-Za-z_$]/.test(codeOnly)
  ) {
    throw tsUnsupportedSyntaxError(filePath, "constructor parameter property");
  }
}

function findMatchingDelimiter(
  source: string,
  startIndex: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  let i = startIndex;
  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const q = ch;
      i += 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === q) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

export function fallbackStripTypeScript(source: string, filePath: string): string {
  detectNonErasableSyntax(source, filePath);

  let code = source;
  const preserveNewlines = (match: string): string => match.replace(/[^\n]/g, " ");

  code = code.replace(/^\s*import\s+type\s+[\s\S]*?from\s+["'][^"']+["']\s*;?/gm, preserveNewlines);
  code = code.replace(
    /^\s*export\s+type\s+\{[^}]*\}(?:\s*from\s+["'][^"']+["'])?\s*;?/gm,
    preserveNewlines,
  );

  code = code.replace(
    /\b(import|export)\s*\{([^}]+)\}/g,
    (full: string, keyword: string, inner: string) => {
      const kept = inner
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !/^type\s+/.test(part));
      if (kept.length === 0) return preserveNewlines(full);
      return `${keyword} { ${kept.join(", ")} }`;
    },
  );

  const stripBlockDeclaration = (input: string, regex: RegExp): string => {
    let result = input;
    let match = regex.exec(result);
    while (match !== null) {
      const braceStart = result.indexOf("{", match.index);
      if (braceStart === -1) break;
      const braceEnd = findMatchingDelimiter(result, braceStart, "{", "}");
      if (braceEnd === -1) break;
      const segment = result.slice(match.index, braceEnd + 1);
      result =
        result.slice(0, match.index) + preserveNewlines(segment) + result.slice(braceEnd + 1);
      regex.lastIndex = match.index + segment.length;
      match = regex.exec(result);
    }
    return result;
  };

  code = stripBlockDeclaration(
    code,
    /(?:^|\n)\s*(?:export\s+)?(?:declare\s+)?interface\s+[A-Za-z_$][A-Za-z0-9_$]*(?:<[^>]*>)?(?:\s+extends\s+[^{]+)?\s*\{/g,
  );

  code = code.replace(
    /(?:^|\n)(\s*(?:export\s+)?(?:declare\s+)?type\s+[A-Za-z_$][A-Za-z0-9_$]*(?:<[^>]*>)?\s*=[^;\n]+;?)/g,
    (full: string, decl: string) =>
      full.slice(0, full.length - decl.length) + preserveNewlines(decl),
  );

  code = code.replace(/\s+as\s+const\b/g, "");
  code = code.replace(
    /\s+(?:as|satisfies)\s+(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>[\]|&\s]*?(?=[,;)\]}\n])/g,
    "",
  );
  code = code.replace(
    /\b(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>[\]|&\s,{}?:]*?(?=\s*[=;])/g,
    "$1 $2",
  );
  code = code.replace(
    /\)\s*:\s*(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>[\]|&\s,{}?:]*?(?=\s*(?:\{|=>))/g,
    ")",
  );
  code = code.replace(
    /([,(]\s*(?:\.\.\.)?[A-Za-z_$][A-Za-z0-9_$]*)\??\s*:\s*(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>[\]|&\s]*?(?=[,)=])/g,
    "$1",
  );
  code = code.replace(/\b(function\s+[A-Za-z_$][A-Za-z0-9_$]*)\s*<[^>()]+>(\s*\()/g, "$1$2");

  return code;
}

export function transpileTypeScriptSource(source: string, filePath: string): string {
  try {
    const nativeStrip = (nodeModule as unknown as NodeModuleWithStrip).stripTypeScriptTypes;
    if (typeof nativeStrip === "function") {
      return nativeStrip(source, {
        mode: "transform",
        sourceUrl: pathToFileURL(filePath).href,
      });
    }
    return fallbackStripTypeScript(source, filePath);
  } catch (error) {
    if (isChekrError(error)) throw error;
    throw tsTranspileError(filePath, error);
  }
}

function rewriteRelativeSpecifiers(
  source: string,
  sourceFile: string,
  fileToCompiledMap: ReadonlyMap<string, string>,
): string {
  const rewrite = (specifier: string): string => {
    if (!specifier.startsWith(".")) return specifier;
    const baseDir = dirname(sourceFile);
    const resolvedBase = resolve(baseDir, specifier);
    const candidates = [
      resolvedBase,
      resolvedBase.replace(/\.js$/, ".ts"),
      resolvedBase.replace(/\.mjs$/, ".mts"),
      `${resolvedBase}.ts`,
      `${resolvedBase}.mts`,
      `${resolvedBase}.js`,
      `${resolvedBase}.mjs`,
      join(resolvedBase, "index.ts"),
      join(resolvedBase, "index.js"),
    ];
    for (const candidate of candidates) {
      const compiledTarget = fileToCompiledMap.get(candidate);
      const compiledFrom = fileToCompiledMap.get(sourceFile);
      if (compiledTarget !== undefined && compiledFrom !== undefined) {
        let rel = relative(dirname(compiledFrom), compiledTarget).replace(/\\/g, "/");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return rel;
      }
    }
    return specifier;
  };

  const requireFromSource = nodeModule.createRequire(pathToFileURL(sourceFile));
  const rewriteBareSpecifier = (specifier: string): string => {
    if (specifier.startsWith(".") || specifier.includes("://") || specifier.startsWith("node:")) {
      return specifier;
    }
    try {
      return pathToFileURL(requireFromSource.resolve(specifier)).href;
    } catch {
      return specifier;
    }
  };

  const rewriteAnySpecifier = (specifier: string): string =>
    specifier.startsWith(".") ? rewrite(specifier) : rewriteBareSpecifier(specifier);

  let out = source.replace(
    /(\b(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'])(\.{1,2}\/[^"']+|[^"'.][^"']*)(["'])/g,
    (_: string, prefix: string, spec: string, suffix: string) =>
      `${prefix}${rewriteAnySpecifier(spec)}${suffix}`,
  );
  out = out.replace(
    /(\bimport\s*\(\s*["'])(\.{1,2}\/[^"']+|[^"'.][^"']*)(["']\s*\))/g,
    (_: string, prefix: string, spec: string, suffix: string) =>
      `${prefix}${rewriteAnySpecifier(spec)}${suffix}`,
  );
  return out;
}

async function atomicWriteUtf8(targetPath: string, content: string): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, content, "utf8");
    await rename(tmp, targetPath);
  } catch (error) {
    try {
      await unlink(tmp);
    } catch {
      // Ignore cleanup errors.
    }
    // If another process won the race and the target now exists, treat as success
    try {
      const info = await stat(targetPath);
      if (info.isFile() && info.size > 0) return;
    } catch {
      // Re-throw original write error below.
    }
    throw error;
  }
}

async function checkCompiledCacheReady(
  manifestPath: string,
  expectedEntry: string,
  expectedSourceHash: string,
): Promise<boolean> {
  try {
    const raw = await readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as {
      readonly version?: number;
      readonly sourceHash?: string;
      readonly entry?: string;
    };
    if (
      parsed.version !== COMPILE_MANIFEST_VERSION ||
      parsed.sourceHash !== expectedSourceHash ||
      parsed.entry !== expectedEntry
    ) {
      return false;
    }
    const info = await stat(expectedEntry);
    return info.isFile();
  } catch {
    return false;
  }
}

export interface PrepareImportableOptions {
  readonly entryFile: AbsolutePath;
  readonly graph: readonly ModuleGraphFile[];
  readonly sourceHash: SourceHash;
  readonly cwd: AbsolutePath;
}

/**
 * Prepare an importable ESM URL for a JS/TS checker module graph.
 * - Zero disk writes on cache hit (verified via atomic `_manifest.json`).
 * - Single-flight deduplication within the same process (`inFlightPrepares`).
 * - Atomic temp+rename writes eliminate concurrent worker SyntaxError races on Windows/NTFS.
 */
export async function prepareImportableModuleUrl(
  options: PrepareImportableOptions,
): Promise<PreparedModuleUrl> {
  const { entryFile, graph, sourceHash, cwd } = options;
  const hasTs = graph.some((entry) => isTypeScriptFile(entry.file));
  if (!hasTs || isBunRuntime()) {
    const url = pathToFileURL(entryFile);
    url.searchParams.set("chekr", sourceHash);
    return { href: url.href, transpiled: false };
  }

  const cacheKey = `${cwd}\0${entryFile}\0${sourceHash}`;
  const inFlight = inFlightPrepares.get(cacheKey);
  if (inFlight !== undefined) return inFlight;

  const task = (async (): Promise<PreparedModuleUrl> => {
    const cacheId = hashString(`${entryFile}\0${sourceHash}`).slice(0, 24);
    const mirrorRoot = join(resolve(cwd), ".chekr-cache", "ts", cacheId);
    const manifestPath = join(mirrorRoot, "_manifest.json");
    const graphRoot = dirname(entryFile);

    const fileToCompiledMap = new Map<string, string>();
    for (const entry of graph) {
      let rel = relative(graphRoot, entry.file).replace(/\\/g, "/");
      if (rel.startsWith("..")) {
        const flatHash = hashString(entry.file).slice(0, 12);
        const baseName = entry.file.split(/[\\/]/).at(-1) ?? "mod.ts";
        rel = `_ext_${flatHash}_${baseName}`;
      }
      const targetRel = isTypeScriptFile(entry.file)
        ? rel.replace(/\.(?:ts|mts|cts)$/i, ".mjs")
        : rel;
      fileToCompiledMap.set(entry.file, join(mirrorRoot, targetRel));
    }

    const entryCompiled = fileToCompiledMap.get(entryFile);
    if (entryCompiled === undefined) {
      throw new Error(`Missing transpiled path for entry module ${entryFile}.`);
    }

    // Check-Before-Write: 0 transpiles and 0 disk writes if already compiled for this sourceHash!
    if (await checkCompiledCacheReady(manifestPath, entryCompiled, sourceHash)) {
      const url = pathToFileURL(entryCompiled);
      url.searchParams.set("chekr", sourceHash);
      return { href: url.href, transpiled: true };
    }

    await mkdir(mirrorRoot, { recursive: true });
    await Promise.all(
      graph.map(async (entry) => {
        const compiledPath = fileToCompiledMap.get(entry.file);
        if (compiledPath === undefined) {
          throw new Error(`Missing transpiled path for ${entry.file}.`);
        }
        const jsSource = isTypeScriptFile(entry.file)
          ? transpileTypeScriptSource(entry.source, entry.file)
          : entry.source;
        const rewritten = rewriteRelativeSpecifiers(jsSource, entry.file, fileToCompiledMap);
        await atomicWriteUtf8(compiledPath, rewritten);
      }),
    );

    await atomicWriteUtf8(
      manifestPath,
      JSON.stringify({
        version: COMPILE_MANIFEST_VERSION,
        sourceHash,
        entry: entryCompiled,
      }),
    );

    const url = pathToFileURL(entryCompiled);
    url.searchParams.set("chekr", sourceHash);
    return { href: url.href, transpiled: true };
  })();

  inFlightPrepares.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlightPrepares.delete(cacheKey);
  }
}
