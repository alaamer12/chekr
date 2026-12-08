import {
  ChekrError,
  flattenCauseChain,
  isChekrError,
  redactText,
  usageError,
} from "../errors/index.ts";

export { ChekrError, isChekrError, usageError };

export function errorMessage(error: unknown): string {
  if (error instanceof ChekrError) return error.externalMessage;
  return redactText(error instanceof Error ? error.message : String(error));
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function formatCliError(error: unknown, options: { readonly debug?: boolean } = {}): string {
  const debug = options.debug === true;
  if (error instanceof ChekrError) {
    const lines = [`chekr [${error.code}] (${error.origin}): ${error.externalMessage}`];
    if (error.fixMessage !== undefined) lines.push(`  Fix: ${error.fixMessage}`);
    if (debug) {
      lines.push(`  Internal: ${error.internalMessage}`);
      const chain = flattenCauseChain(error);
      if (chain.length > 1) lines.push(`  Cause: ${chain.slice(1).join(" -> ")}`);
    }
    return `${lines.join("\n")}\n`;
  }

  const safeMsg = errorMessage(error);
  const lines = [`chekr [RUN-001] (internal): ${safeMsg}`];
  if (debug && error instanceof Error && error.stack !== undefined) {
    lines.push(redactText(error.stack));
  }
  return `${lines.join("\n")}\n`;
}
