import { createRunOptions, resolveOutputFormat } from "../cli/run-options.js";
import { run } from "../core/engine.js";
import { formatAgentJson, renderTerminal } from "../reporters/index.js";

export function runExitCode(result) {
  if (result.status === "cancelled") return 130;
  return result.passed ? 0 : 1;
}

export function renderRunReport(result, { format, isTTY }) {
  if (format === "terminal") {
    return renderTerminal(result, { color: isTTY === true });
  }
  return formatAgentJson(result);
}

export async function runCommand(parsed, context) {
  const { options, config, progress } = await createRunOptions(parsed, context);
  const result = await run(options);
  const format = resolveOutputFormat(config, parsed.invocation, options.format, context.isTTY);
  const report = renderRunReport(result, { format, isTTY: context.isTTY });

  return {
    exitCode: runExitCode(result),
    stdout: `${report}\n`,
    stderr: progress.join(""),
  };
}
