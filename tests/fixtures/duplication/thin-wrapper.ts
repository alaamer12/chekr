// @ts-nocheck - user-land checker fixture; intentionally untyped babel-AST code, exercised via runtime loading tests.
const DEFAULT_MAX_LOGICAL_LINES = 4;

export function sliceFunctionSource(source, fn) {
  if (!source) return "";
  const lines = source.split("\n");
  const start = Math.max(0, fn.startLine - 1);
  const end = Math.min(lines.length, fn.endLine);
  return lines.slice(start, end).join("\n");
}

function mergeContinuationLines(lines) {
  const merged = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (
      merged.length > 0 &&
      (/^[.)\]},]/.test(line) ||
        /^[{]/.test(line) ||
        merged[merged.length - 1].endsWith(",") ||
        merged[merged.length - 1].endsWith("(") ||
        merged[merged.length - 1].endsWith("{"))
    ) {
      merged[merged.length - 1] += ` ${line}`;
    } else {
      merged.push(line);
    }
  }
  return merged;
}

export function getLogicalLineCount(fn, source) {
  if (fn.bodyStmts?.length) return fn.bodyStmts.length;

  const chunk = sliceFunctionSource(source, fn);
  if (!chunk) return 0;

  const withoutBlockComments = chunk.replace(/\/\*[\s\S]*?\*\//g, "");
  const physical = withoutBlockComments
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => line.length > 0);

  const inner = physical.filter(
    (line, index) =>
      !(index === 0 && /^(export\s+)?(async\s+)?function\b/.test(line)) &&
      line !== "{" &&
      line !== "}",
  );

  return mergeContinuationLines(inner).length;
}

export function isThinWrapper(fn, source, maxLogicalLines = DEFAULT_MAX_LOGICAL_LINES) {
  if (!fn.name) return false;
  return getLogicalLineCount(fn, source) <= maxLogicalLines;
}

export function stripForCompare(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function getWrapperCallSignature(fn, source) {
  const body = stripForCompare(sliceFunctionSource(source, fn) || (fn.bodyStmts ?? []).join("\n"));

  const trpcPath = body.match(
    /\b(?:trpc|trpcClient)(?:\?\.)?((?:\w+\.)*\w+)\.(useQuery|useMutation|useQueries|useInfiniteQuery)\b/,
  );
  if (trpcPath) return `${trpcPath[2]}:${trpcPath[1]}`;

  const genericCall = body.match(/\breturn\s+([\w$.?]+\([^)]*\))/);
  if (genericCall) return `return:${genericCall[1]}`;

  return body;
}

export function shouldSuppressThinWrapperPair(fnA, fnB, sourceA, sourceB) {
  if (!isThinWrapper(fnA, sourceA) || !isThinWrapper(fnB, sourceB)) return false;

  const sigA = getWrapperCallSignature(fnA, sourceA);
  const sigB = getWrapperCallSignature(fnB, sourceB);
  return sigA !== sigB;
}
