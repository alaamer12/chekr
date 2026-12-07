import { execFile } from "node:child_process";
import { gitTargetError } from "../../errors/index.js";
import { normalizeRelativePath } from "./filesystem.js";

const MAX_GIT_OUTPUT = 64 * 1024 * 1024;

function runGit(args, cwd, signal) {
  signal.throwIfAborted();

  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      { cwd, encoding: "utf8", signal, windowsHide: true, maxBuffer: MAX_GIT_OUTPUT },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      },
    );
  });
}

function parseGitPaths(output) {
  return output.split("\0").filter(Boolean).map(normalizeRelativePath);
}

export async function selectGitPaths(root, mode, signal) {
  let inRepository;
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
  const commands =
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
