import { execFile } from "node:child_process";
import { normalizeRelativePath } from "./filesystem.js";

const MAX_GIT_OUTPUT = 64 * 1024 * 1024;

/**
 * @param {string[]} args
 * @param {string} cwd
 * @param {AbortSignal} signal
 * @returns {Promise<string>}
 */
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

/** @param {string} output */
function parseGitPaths(output) {
  return output.split("\0").filter(Boolean).map(normalizeRelativePath);
}

/**
 * @param {string} root
 * @param {import("../../../types/contracts.d.ts").TargetMode} mode
 * @param {AbortSignal} signal
 * @returns {Promise<string[]>}
 */
export async function selectGitPaths(root, mode, signal) {
  let inRepository;
  try {
    inRepository = await runGit(["rev-parse", "--is-inside-work-tree"], root, signal);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new Error(`Cannot resolve "${mode}" target outside a Git repository: ${root}`, {
      cause: error,
    });
  }

  if (inRepository.trim() !== "true") {
    throw new Error(`Cannot resolve "${mode}" target outside a Git repository: ${root}`);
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
    /** @type {string[]} */
    const paths = [];
    for (const args of commands) {
      signal.throwIfAborted();
      paths.push(...parseGitPaths(await runGit(args, root, signal)));
    }
    return [...new Set(paths)].sort();
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new Error(`Failed to resolve Git "${mode}" paths for target root: ${root}`, {
      cause: error,
    });
  }
}
