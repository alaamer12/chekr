import { createRunOptions } from "../cli/run-options.ts";
import { run } from "../core/engine.ts";
import { formatAgentJson, renderTerminal } from "../reporters/index.ts";
import type {
  CliContext,
  CliOutcome,
  ExitCode,
  OutputFormat,
  ParsedArgv,
  RunResult,
} from "../types/index.ts";

export function runExitCode(result: RunResult): ExitCode {
  if (result.status === "cancelled") return 130;
  return result.passed ? 0 : 1;
}

export function renderRunReport(
  result: RunResult,
  options: { readonly format: OutputFormat; readonly isTTY: boolean },
): string {
  if (options.format === "terminal") {
    return renderTerminal(result, { color: options.isTTY });
  }
  return formatAgentJson(result);
}

export async function runCommand(parsed: ParsedArgv, context: CliContext): Promise<CliOutcome> {
  const { options, format, bufferedStderr } = await createRunOptions(parsed, context);
  const result = await run(options);
  const report = renderRunReport(result, { format, isTTY: context.isTTY });

  return {
    exitCode: runExitCode(result),
    stdout: `${report}\n`,
    stderr: bufferedStderr.join(""),
  };
}
