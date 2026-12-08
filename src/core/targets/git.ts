import { execFile } from "node:child_process";
import { gitTargetError } from "../../errors/index.ts";
import type { AbsolutePath, RelativePosixPath, TargetMode } from "../../types/index.ts";
import { normalizeRelativePath } from "./filesystem.ts";

const MAX_GIT_OUTPUT = 64 * 1024 * 1024;

function runGit(args: readonly string[], cwd: AbsolutePath, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();

  return new Promise<string>((resolve, reject) => {
    execFile(
      "git",
      [...args],
      { cwd, encoding: "utf8", signal, windowsHide: true, maxBuffer: MAX_GIT_OUTPUT },
      (error, stdout) => {
        if (error !== null) reject(error);
        else resolve(stdout);
      },
    );
  });
}

function parseGitPaths(output: string): readonly RelativePosixPath[] {
  return output.split("\0").filter(Boolean).map(normalizeRelativePath);
}

export async function selectGitPaths(
  root: AbsolutePath,
  mode: TargetMode,
  signal: AbortSignal,
): Promise<readonly RelativePosixPath[]> {
  let inRepository: string;
  try {
    inRepository = await runGit(["rev-parse", "--is-inside-work-tree"], root, signal);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw gitTargetError(mode, root, error);
  }

  if (inRepository.trim() !== "true") {
    throw gitTargetError(mode, root);
  }

  const diffArgs = ["diff", "--relative", "--name-only", "--no-renames", "--no-ext-diff", "-z"];
  const commands: readonly (readonly string[])[] =
    mode === "staged"
      ? [[...diffArgs, "--cached", "--"]]
      : [
          [...diffArgs, "--"],
          [...diffArgs, "--cached", "--"],
          ["ls-files", "--others", "--exclude-standard", "-z", "--"],
        ];

  try {
    const outputs = await Promise.all(commands.map((args) => runGit(args, root, signal)));
    const paths = outputs.flatMap(parseGitPaths);
    return [...new Set(paths)].sort();
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw gitTargetError(mode, root, error);
  }
}
