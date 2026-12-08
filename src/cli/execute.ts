import { initCommand } from "../commands/init.ts";
import { listCommand } from "../commands/list.ts";
import { runCommand } from "../commands/run.ts";
import { validateCommand } from "../commands/validate.ts";
import { assertNever, type CliContext, type CliOutcome, type ExitCode } from "../types/index.ts";
import { formatCliError, isAbortError, isChekrError } from "./errors.ts";
import { renderCommandHelp, renderGlobalHelp } from "./help.ts";
import { packageVersion } from "./package-version.ts";
import { parseArgv } from "./parse-argv.ts";

function outcome(exitCode: ExitCode, stdout = "", stderr = ""): CliOutcome {
  return { exitCode, stdout, stderr };
}

function errorOutcome(error: unknown, signal: AbortSignal | undefined, debug: boolean): CliOutcome {
  if (isAbortError(error) || signal?.aborted === true) {
    return outcome(130, "", "chekr [CLI-005] (external): Cancelled\n");
  }
  const exitCode: ExitCode = isChekrError(error) ? error.exitCode : 2;
  return outcome(exitCode, "", formatCliError(error, { debug }));
}

export async function executeCli(
  argv: readonly string[],
  context: Partial<CliContext> = {},
): Promise<CliOutcome> {
  const settings: CliContext = {
    cwd: context.cwd ?? process.cwd(),
    isTTY: context.isTTY ?? Boolean(process.stdout.isTTY),
    isStderrTTY: context.isStderrTTY ?? Boolean(process.stderr.isTTY),
    ...(context.writeStderr !== undefined ? { writeStderr: context.writeStderr } : {}),
    ...(context.signal !== undefined ? { signal: context.signal } : {}),
  };
  let debug = process.env["CHEKR_DEBUG"] === "1";

  try {
    const parsed = parseArgv(argv);
    if (parsed.flags.debug === true) debug = true;
    if (parsed.version) return outcome(0, `${await packageVersion()}\n`);
    if (parsed.help) {
      const version = await packageVersion();
      const help = parsed.commandExplicit
        ? renderCommandHelp(version, parsed.command)
        : renderGlobalHelp(version);
      return outcome(0, `${help}\n`);
    }

    switch (parsed.command) {
      case "run":
        return await runCommand(parsed, settings);
      case "list":
        return await listCommand(parsed, settings);
      case "validate":
        return await validateCommand(parsed, settings);
      case "init":
        return await initCommand(parsed, settings);
      default:
        return assertNever(parsed.command, "Unknown CLI command");
    }
  } catch (error) {
    return errorOutcome(error, settings.signal, debug);
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<ExitCode> {
  const controller = new AbortController();
  const cancel = (): void => {
    const error = new Error("Cancelled");
    error.name = "AbortError";
    controller.abort(error);
  };
  process.on("SIGINT", cancel);

  let result: CliOutcome;
  try {
    result = await executeCli(argv, {
      signal: controller.signal,
      isTTY: Boolean(process.stdout.isTTY),
      isStderrTTY: Boolean(process.stderr.isTTY),
      writeStderr: (chunk) => {
        process.stderr.write(chunk);
      },
    });
  } finally {
    process.removeListener("SIGINT", cancel);
  }

  if (result.stdout.length > 0) process.stdout.write(result.stdout);
  if (result.stderr.length > 0) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
  return result.exitCode;
}
