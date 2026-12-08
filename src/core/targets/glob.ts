const compiledPatternCache = new Map<string, readonly RegExp[]>();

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

function compilePatterns(patterns: readonly string[]): readonly RegExp[] {
  const key = JSON.stringify(patterns);
  let compiled = compiledPatternCache.get(key);
  if (compiled === undefined) {
    compiled = patterns.flatMap((pattern) => expandBraces(pattern).map(globToRegExp));
    compiledPatternCache.set(key, compiled);
  }
  return compiled;
}

export function matchesAny(filePath: string, patterns: readonly string[] | undefined): boolean {
  if (patterns === undefined) return true;
  if (patterns.length === 0) return false;
  const normalized = filePath.replace(/\\/g, "/");
  const regexes = compilePatterns(patterns);
  return regexes.some((regex) => regex.test(normalized));
}
