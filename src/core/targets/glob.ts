const singlePatternCache = new Map<string, readonly RegExp[]>();
const multiPatternCache = new WeakMap<readonly string[], readonly RegExp[]>();

function expandBraces(pattern: string): readonly string[] {
  const match = pattern.match(/\{([^}]+)\}/);
  if (match === null) return [pattern];

  const alternatives = (match[1] ?? "").split(",").map((value) => value.trim());
  return alternatives.flatMap((alternative) =>
    expandBraces(pattern.replace(match[0], alternative)),
  );
}

function globToRegExp(glob: string): RegExp {
  let regex = "^";
  let index = 0;

  while (index < glob.length) {
    if (glob[index] === "*" && glob[index + 1] === "*") {
      if (glob[index + 2] === "/") {
        regex += "(?:.*/)?";
        index += 3;
      } else {
        regex += ".*";
        index += 2;
      }
      continue;
    }

    if (glob[index] === "*") {
      regex += "[^/]*";
      index += 1;
      continue;
    }

    if (glob[index] === "?") {
      regex += "[^/]";
      index += 1;
      continue;
    }

    regex += (glob[index] ?? "").replace(/[.+^${}()|[\]\\]/g, "\\$&");
    index += 1;
  }

  return new RegExp(`${regex}$`);
}

function compileSinglePattern(pattern: string): readonly RegExp[] {
  let compiled = singlePatternCache.get(pattern);
  if (compiled === undefined) {
    compiled = expandBraces(pattern).map(globToRegExp);
    singlePatternCache.set(pattern, compiled);
  }
  return compiled;
}

export function compilePatterns(patterns: readonly string[]): readonly RegExp[] {
  const cached = multiPatternCache.get(patterns);
  if (cached !== undefined) return cached;
  const compiled = patterns.flatMap(compileSinglePattern);
  multiPatternCache.set(patterns, compiled);
  return compiled;
}

export function compileGlobMatcher(
  patterns: readonly string[] | undefined,
): (filePath: string) => boolean {
  if (patterns === undefined) return () => true;
  if (patterns.length === 0) return () => false;
  const regexes = compilePatterns(patterns);
  return (filePath: string): boolean => {
    const normalized = filePath.includes("\\") ? filePath.replace(/\\/g, "/") : filePath;
    for (let i = 0; i < regexes.length; i += 1) {
      if (regexes[i]?.test(normalized) === true) return true;
    }
    return false;
  };
}

export function matchesAny(filePath: string, patterns: readonly string[] | undefined): boolean {
  if (patterns === undefined) return true;
  if (patterns.length === 0) return false;
  const normalized = filePath.includes("\\") ? filePath.replace(/\\/g, "/") : filePath;
  const regexes = compilePatterns(patterns);
  for (let i = 0; i < regexes.length; i += 1) {
    if (regexes[i]?.test(normalized) === true) return true;
  }
  return false;
}

/**
 * Extract static directory names and root-relative directory prefixes that can be
 * pruned EARLY during filesystem traversal (e.g. `**\/__tests__\/**` -> dir name `__tests__`,
 * `.chekr/**` -> prefix `.chekr`).
 */
export function extractStaticPruneDirs(exclude: readonly string[] | undefined): {
  readonly dirNames: ReadonlySet<string>;
  readonly relPrefixes: ReadonlySet<string>;
} {
  const dirNames = new Set<string>();
  const relPrefixes = new Set<string>();
  if (exclude === undefined) return { dirNames, relPrefixes };

  for (const raw of exclude) {
    const pattern = raw.replace(/\\/g, "/").trim();
    const anySegment = pattern.match(/^\*\*\/([^/*?{}]+)\/\*\*$/);
    if (anySegment?.[1] !== undefined) {
      dirNames.add(anySegment[1]);
      continue;
    }
    const rootPrefix = pattern.match(/^([^/*?{}]+(?:\/[^/*?{}]+)*)\/\*\*$/);
    if (rootPrefix?.[1] !== undefined) {
      relPrefixes.add(rootPrefix[1]);
    }
  }
  return { dirNames, relPrefixes };
}
