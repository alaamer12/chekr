/**
 * @typedef {{ write?: (value: string) => void, error?: (value: string) => void }} LoggerWriter
 * @typedef {{ debug: (...values: unknown[]) => void, info: (...values: unknown[]) => void, warn: (...values: unknown[]) => void, error: (...values: unknown[]) => void, child: (context: string) => Logger }} Logger
 */

function stringify(values) {
  return values.map((value) => (typeof value === "string" ? value : String(value))).join(" ");
}

/** @param {LoggerWriter} [writer] @param {string} [prefix] @returns {Logger} */
export function createLogger(writer = {}, prefix = "") {
  const format = (values) => `${prefix ? `[${prefix}] ` : ""}${stringify(values)}`;
  return {
    debug: (...values) => writer.write?.(format(values)),
    info: (...values) => writer.write?.(format(values)),
    warn: (...values) => writer.error?.(format(values)),
    error: (...values) => writer.error?.(format(values)),
    child: (context) => createLogger(writer, prefix ? `${prefix}:${context}` : context),
  };
}

export const logger = createLogger({
  write: (value) => process.stdout.write(`${value}\n`),
  error: (value) => process.stderr.write(`${value}\n`),
});
