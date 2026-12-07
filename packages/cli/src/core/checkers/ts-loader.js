import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import * as nodeModule from "node:module";
import { dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { tsTranspileError, tsUnsupportedSyntaxError } from "../../errors/index.js";

const TS_EXTENSIONS = new Set([".ts", ".mts", ".cts"]);

export function isTypeScriptFile(filePath) {
  return TS_EXTENSIONS.has(extname(filePath).toLowerCase());
}

export function isBunRuntime() {
  return typeof process !== "undefined" && Boolean(process.versions?.bun);
}

export function hasNativeStripTypeScriptTypes() {
  return typeof nodeModule.stripTypeScriptTypes === "function";
}

function stripNonCodeRanges(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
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

function detectNonErasableSyntax(source, filePath) {
  const codeOnly = stripNonCodeRanges(source);
  if (/\b(?:const\s+)?enum\s+[A-Za-z_$]/.test(codeOnly)) {
    throw tsUnsupportedSyntaxError(filePath, "enum declaration");
  }
  if (/\bnamespace\s+[A-Za-z_$]/.test(codeOnly)) {
    throw tsUnsupportedSyntaxError(filePath, "namespace declaration");
  }
  if (/\bconstructor\s*\([^)]*\b(?:public|private|protected|readonly)\s+[A-Za-z_$]/.test(codeOnly)) {
    throw tsUnsupportedSyntaxError(filePath, "constructor parameter property");
  }
}

function findMatchingDelimiter(source, startIndex, openChar, closeChar) {
  let depth = 0;
  let i = startIndex;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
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

export function fallbackStripTypeScript(source, filePath) {
  detectNonErasableSyntax(source, filePath);

  let code = source;
  const preserveNewlines = (match) => match.replace(/[^\n]/g, " ");

  code = code.replace(
    /^\s*import\s+type\s+[\s\S]*?from\s+["'][^"']+["']\s*;?/gm,
    preserveNewlines,
  );
  code = code.replace(
    /^\s*export\s+type\s+\{[^}]*\}(?:\s*from\s+["'][^"']+["'])?\s*;?/gm,
    preserveNewlines,
  );

  code = code.replace(
    /\b(import|export)\s*\{([^}]+)\}/g,
    (full, keyword, inner) => {
      const kept = inner
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !/^type\s+/.test(part));
      if (kept.length === 0) return preserveNewlines(full);
      return `${keyword} { ${kept.join(", ")} }`;
    },
  );

  const stripBlockDeclaration = (input, regex) => {
    let result = input;
    let match;
    while ((match = regex.exec(result)) !== null) {
      const braceStart = result.indexOf("{", match.index);
      if (braceStart === -1) break;
      const braceEnd = findMatchingDelimiter(result, braceStart, "{", "}");
      if (braceEnd === -1) break;
      const segment = result.slice(match.index, braceEnd + 1);
      result =
        result.slice(0, match.index) +
        preserveNewlines(segment) +
        result.slice(braceEnd + 1);
      regex.lastIndex = match.index + segment.length;
    }
    return result;
  };

  code = stripBlockDeclaration(
    code,
    /(?:^|\n)\s*(?:export\s+)?(?:declare\s+)?interface\s+[A-Za-z_$][A-Za-z0-9_$]*(?:<[^>]*>)?(?:\s+extends\s+[^{]+)?\s*\{/g,
  );

  code = code.replace(
    /(?:^|\n)(\s*(?:export\s+)?(?:declare\s+)?type\s+[A-Za-z_$][A-Za-z0-9_$]*(?:<[^>]*>)?\s*=[^;\n]+;?)/g,
    (full, decl) => full.slice(0, full.length - decl.length) + preserveNewlines(decl),
  );

  code = code.replace(/\s+as\s+const\b/g, "");
  code = code.replace(
    /\s+(?:as|satisfies)\s+(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>\[\]|&\s]*?(?=[,;\)\]\}\n])/g,
    "",
  );
  code = code.replace(
    /\b(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>\[\]|&\s,{}?:]*?(?=\s*[=;])/g,
    "$1 $2",
  );
  code = code.replace(
    /\)\s*:\s*(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>\[\]|&\s,{}?:]*?(?=\s*(?:\{|=>))/g,
    ")",
  );
  code = code.replace(
    /([,(]\s*(?:\.\.\.)?[A-Za-z_$][A-Za-z0-9_$]*)\??\s*:\s*(?:readonly\s+)?[A-Za-z_$][A-Za-z0-9_$.<>\[\]|&\s]*?(?=[,)=])/g,
    "$1",
  );
  code = code.replace(
    /\b(function\s+[A-Za-z_$][A-Za-z0-9_$]*)\s*<[^>()]+>(\s*\()/g,
    "$1$2",
  );

  return code;
}

export function transpileTypeScriptSource(source, filePath) {
  try {
    if (hasNativeStripTypeScriptTypes()) {
      return nodeModule.stripTypeScriptTypes(source, {
        mode: "transform",
        sourceUrl: pathToFileURL(filePath).href,
      });
    }
    return fallbackStripTypeScript(source, filePath);
  } catch (error) {
    if (error && error.name === "ChekrError") throw error;
    throw tsTranspileError(filePath, error);
  }
}

function rewriteRelativeSpecifiers(source, sourceFile, fileToCompiledMap) {
  const rewrite = (specifier) => {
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
      if (fileToCompiledMap.has(candidate)) {
        const compiledTarget = fileToCompiledMap.get(candidate);
        const compiledFrom = fileToCompiledMap.get(sourceFile);
        let rel = relative(dirname(compiledFrom), compiledTarget).replace(/\\/g, "/");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return rel;
      }
    }
    return specifier;
  };

  let out = source.replace(
    /(\b(?:import|export)\s+(?:[^;]*?\s+from\s+)?["'])(\.{1,2}\/[^"']+)(["'])/g,
    (_, prefix, spec, suffix) => `${prefix}${rewrite(spec)}${suffix}`,
  );
  out = out.replace(
    /(\bimport\s*\(\s*["'])(\.{1,2}\/[^"']+)(["']\s*\))/g,
    (_, prefix, spec, suffix) => `${prefix}${rewrite(spec)}${suffix}`,
  );
  return out;
}

export async function prepareImportableModuleUrl({ entryFile, graph, sourceHash, cwd }) {
  const hasTs = graph.some((entry) => isTypeScriptFile(entry.file));
  if (!hasTs || isBunRuntime()) {
    const url = pathToFileURL(entryFile);
    url.searchParams.set("chekr", sourceHash);
    return { href: url.href, transpiled: false };
  }

  const cacheId = createHash("sha256").update(`${entryFile}\0${sourceHash}`).digest("hex").slice(0, 24);
  const mirrorRoot = join(resolve(cwd), ".chekr-cache", "ts", cacheId);
  const graphRoot = dirname(entryFile);

  const fileToCompiledMap = new Map();
  for (const entry of graph) {
    let rel = relative(graphRoot, entry.file).replace(/\\/g, "/");
    if (rel.startsWith("..")) {
      const flatHash = createHash("sha256").update(entry.file).digest("hex").slice(0, 12);
      rel = `_ext_${flatHash}_${entry.file.split(/[\\/]/).at(-1)}`;
    }
    const targetRel = isTypeScriptFile(entry.file)
      ? rel.replace(/\.(?:ts|mts|cts)$/i, ".mjs")
      : rel;
    fileToCompiledMap.set(entry.file, join(mirrorRoot, targetRel));
  }

  await mkdir(mirrorRoot, { recursive: true });
  await Promise.all(
    graph.map(async (entry) => {
      const compiledPath = fileToCompiledMap.get(entry.file);
      await mkdir(dirname(compiledPath), { recursive: true });
      const jsSource = isTypeScriptFile(entry.file)
        ? transpileTypeScriptSource(entry.source, entry.file)
        : entry.source;
      const rewritten = rewriteRelativeSpecifiers(jsSource, entry.file, fileToCompiledMap);
      await writeFile(compiledPath, rewritten, "utf8");
    }),
  );

  const entryCompiled = fileToCompiledMap.get(entryFile);
  const url = pathToFileURL(entryCompiled);
  url.searchParams.set("chekr", sourceHash);
  return { href: url.href, transpiled: true };
}
