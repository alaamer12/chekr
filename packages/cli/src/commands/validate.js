import { inspectCheckerEntries } from "../cli/checkers.js";
import { CliError, errorMessage } from "../cli/errors.js";
import { loadConfigForCommand } from "../cli/run-options.js";
import { resolveRunConfig } from "../core/config/index.js";

function validationFailure(errors) {
  return {
    exitCode: 2,
    stdout: "",
    stderr: `${JSON.stringify({ valid: false, errors }, null, 2)}\n`,
  };
}

export async function validateCommand(parsed, context) {
  let config;
  try {
    config = await loadConfigForCommand(context.cwd, parsed.flags.config);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return validationFailure([{ code: error.code, message: error.message }]);
  }

  const { checkers, errors } = await inspectCheckerEntries(config, context.cwd);

  if (errors.length > 0) return validationFailure(errors);

  try {
    await resolveRunConfig(config, { cwd: context.cwd });
  } catch (error) {
    return validationFailure([{ code: "config", message: errorMessage(error) }]);
  }

  return {
    exitCode: 0,
    stdout: `Configuration valid: ${checkers.length} checker(s).\n`,
    stderr: "",
  };
}
