import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const testDirectory = dirname(fileURLToPath(import.meta.url));
export const cliDirectory = resolve(testDirectory, "../..");
export const binPath = join(cliDirectory, "src", "bin.js");
export const contractsUrl = pathToFileURL(join(cliDirectory, "src", "contracts", "index.js")).href;

const temporaryDirectories = [];

export async function temporaryProject() {
  const cwd = await mkdtemp(join(tmpdir(), "chekr-cli-"));
  temporaryDirectories.push(cwd);
  await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, "package.json"), '{"type":"module"}\n');
  return cwd;
}

export async function cleanupProjects() {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
}

export async function writeConfig(cwd, config) {
  await writeFile(
    join(cwd, "chekr.config.js"),
    `import { defineConfig } from ${JSON.stringify(contractsUrl)};\n` +
      `export default defineConfig(${JSON.stringify(config, null, 2)});\n`,
  );
}

export async function writeChecker(cwd, name, source) {
  const directory = join(cwd, ".chekr", "checks");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${name}.js`), source);
}

export function checkerSource(name, body = "return { issues: [] };", input = "") {
  return (
    `import { defineChecker } from ${JSON.stringify(contractsUrl)};\n` +
    `export default defineChecker({ name: ${JSON.stringify(name)}, description: ${JSON.stringify(`${name} checker`)}, run(${input}) { ${body} } });\n`
  );
}

export function spawnCli(args, cwd = cliDirectory) {
  return spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 15_000,
  });
}
