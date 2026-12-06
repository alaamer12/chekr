import { initCommand } from "../commands/init.js";
import { listCommand } from "../commands/list.js";
import { runCommand } from "../commands/run.js";
import { validateCommand } from "../commands/validate.js";
import { CliError, errorMessage, isAbortError } from "./errors.js";
import { renderCommandHelp, renderGlobalHelp } from "./help.js";
import { packageVersion } from "./package-version.js";
import { parseArgv } from "./parse-argv.js";
import { singleLine } from "./text.js";

function outcome(exitCode, stdout = "", stderr = "") {
  return { exitCode, stdout, stderr };
}

function errorOutcome(error, signal) {
  if (isAbortError(error) || signal?.aborted) {
    return outcome(130, "", "Cancelled\n");
  }
  const exitCode = error instanceof CliError ? error.exitCode : 2;
  return outcome(exitCode, "", `chekr: ${singleLine(errorMessage(error))}\n`);
}

export async function executeCli(argv, context = {}) {
  const settings = {
    cwd: context.cwd ?? process.cwd(),
    isTTY: context.isTTY ?? Boolean(process.stdout.isTTY),
    signal: context.signal,
  };

  try {
    const parsed = parseArgv(argv);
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
        throw new Error(`Unknown command: ${parsed.command}`);
    }
  } catch (error) {
    return errorOutcome(error, settings.signal);
  }
}

export async function main(argv = process.argv.slice(2)) {
  const controller = new AbortController();
  const cancel = () => {
    const error = new Error("Cancelled");
    error.name = "AbortError";
    controller.abort(error);
  };
  process.on("SIGINT", cancel);

  let result;
  try {
    result = await executeCli(argv, {
      signal: controller.signal,
      isTTY: Boolean(process.stdout.isTTY),
    });
  } finally {
    process.removeListener("SIGINT", cancel);
  }

  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
  return result.exitCode;
}
