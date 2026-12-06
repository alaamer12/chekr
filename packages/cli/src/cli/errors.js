export class CliError extends Error {
  constructor(message, { code = "cli-error", exitCode = 2, cause, checker, file } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "CliError";
    this.code = code;
    this.exitCode = exitCode;
    if (checker !== undefined) this.checker = checker;
    if (file !== undefined) this.file = file;
  }
}

export class UsageError extends CliError {
  constructor(message) {
    super(message, { code: "usage" });
    this.name = "UsageError";
  }
}

export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function isAbortError(error) {
  return error instanceof Error && error.name === "AbortError";
}
