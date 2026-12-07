import { inspectCheckerEntries } from "../cli/checkers.js";
import { loadConfigForCommand } from "../cli/run-options.js";
import { resolveRunConfig } from "../core/config/index.js";
import { isChekrError, serializeError } from "../errors/index.js";

function validationFailure(errors) {
  return {
    exitCode: 2,
    stdout: "",
    stderr: `${JSON.stringify({ valid: false, errors }, null, 2)}\n`,
  };
}

export async function validateCommand(parsed, context) {
  const debug = parsed.flags.debug === true || process.env.CHEKR_DEBUG === "1";
  let config;
  try {
    config = await loadConfigForCommand(context.cwd, parsed.flags.config);
  } catch (error) {
    if (!isChekrError(error)) throw error;
    return validationFailure([serializeError(error, { includeInternal: debug })]);
  }

  const { checkers, errors } = await inspectCheckerEntries(config, context.cwd);
  if (errors.length > 0) return validationFailure(errors);

  let resolved;
  try {
    resolved = await resolveRunConfig(config, { cwd: context.cwd });
  } catch (error) {
    return validationFailure([serializeError(error, { includeInternal: debug })]);
  }

  const warnSuffix =
    resolved.warnings.length > 0 ? `, ${resolved.warnings.length} warning(s)` : "";
  return {
    exitCode: 0,
    stdout: `Configuration valid: ${checkers.length} root checker(s), ${resolved.checkers.length} runnable task(s) (concurrency=${resolved.concurrency}, isolation=${resolved.isolation}${warnSuffix}).\n`,
    stderr: "",
  };
}
