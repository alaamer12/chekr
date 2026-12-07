import {
  ChekrError,
  flattenCauseChain,
  isChekrError,
  redactText,
  usageError,
} from "../errors/index.js";

export { ChekrError, isChekrError, usageError };

export function errorMessage(error) {
  if (error instanceof ChekrError) return error.externalMessage;
  return redactText(error instanceof Error ? error.message : String(error));
}

export function isAbortError(error) {
  return error instanceof Error && error.name === "AbortError";
}

export function formatCliError(error, { debug = false } = {}) {
  if (error instanceof ChekrError) {
    const lines = [`chekr [${error.code}] (${error.origin}): ${error.externalMessage}`];
    if (error.fixMessage) lines.push(`  Fix: ${error.fixMessage}`);
    if (debug) {
      lines.push(`  Internal: ${error.internalMessage}`);
      const chain = flattenCauseChain(error);
      if (chain.length > 1) lines.push(`  Cause: ${chain.slice(1).join(" -> ")}`);
    }
    return `${lines.join("\n")}\n`;
  }

  const safeMsg = errorMessage(error);
  const lines = [`chekr [RUN-001] (internal): ${safeMsg}`];
  if (debug && error instanceof Error && error.stack) {
    lines.push(redactText(error.stack));
  }
  return `${lines.join("\n")}\n`;
}
