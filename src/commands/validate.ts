import { inspectCheckerEntries } from "../cli/checkers.ts";
import { loadConfigForCommand } from "../cli/run-options.ts";
import { resolveRunConfig } from "../core/config/index.ts";
import { isChekrError, serializeError } from "../errors/index.ts";
import type {
  ChekrConfig,
  CliContext,
  CliOutcome,
  ParsedArgv,
  ResolvedRunConfig,
  SerializedError,
} from "../types/index.ts";

function validationFailure(errors: readonly SerializedError[]): CliOutcome {
  return {
    exitCode: 2,
    stdout: "",
    stderr: `${JSON.stringify({ valid: false, errors }, null, 2)}\n`,
  };
}

export async function validateCommand(
  parsed: ParsedArgv,
  context: CliContext,
): Promise<CliOutcome> {
  const debug = parsed.flags.debug === true || process.env["CHEKR_DEBUG"] === "1";
  let config: ChekrConfig;
  try {
    config = await loadConfigForCommand(context.cwd, parsed.flags.config);
  } catch (error) {
    if (!isChekrError(error)) throw error;
    return validationFailure([serializeError(error, { includeInternal: debug })]);
  }

  const { checkers, errors } = await inspectCheckerEntries(config, context.cwd, { debug });
  if (errors.length > 0) return validationFailure(errors);

  let resolved: ResolvedRunConfig;
  try {
    resolved = await resolveRunConfig(config, { cwd: context.cwd });
  } catch (error) {
    return validationFailure([serializeError(error, { includeInternal: debug })]);
  }

  const warnSuffix = resolved.warnings.length > 0 ? `, ${resolved.warnings.length} warning(s)` : "";
  return {
    exitCode: 0,
    stdout: `Configuration valid: ${checkers.length} root checker(s), ${resolved.checkers.length} runnable task(s) (concurrency=${resolved.concurrency}, isolation=${resolved.isolation}${warnSuffix}).\n`,
    stderr: "",
  };
}
