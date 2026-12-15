/**
 * matchesScope — cross-platform file path scope matching with compiled RegExp caching.
 *
 * Compiles each glob pattern ONCE per process instead of re-building RegExp
 * objects on every file × checker evaluation.
 */

const compiledGlobCache = new Map();

function getGlobRegex(pattern) {
  let regex = compiledGlobCache.get(pattern);
  if (regex === undefined) {
    const regexPattern = pattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "___DOUBLESTAR___")
      .replace(/\*/g, "[^/]*")
      .replace(/___DOUBLESTAR___/g, ".*");
    regex = new RegExp(`^${regexPattern}$`);
    compiledGlobCache.set(pattern, regex);
  }
  return regex;
}

export function matchesScope(filePath, scope) {
  const normalisedPath = filePath.includes("\\") ? filePath.replace(/\\/g, "/") : filePath;
  for (let i = 0; i < scope.length; i += 1) {
    const pattern = scope[i];
    if (pattern.includes("**") || pattern.includes("*")) {
      if (getGlobRegex(pattern).test(normalisedPath)) return true;
    } else if (normalisedPath.startsWith(pattern)) {
      return true;
    }
  }
  return false;
}
