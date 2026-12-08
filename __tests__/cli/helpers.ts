import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const testDirectory = dirname(fileURLToPath(import.meta.url));
export const cliDirectory = resolve(testDirectory, "../..");
export const distDirectory = join(cliDirectory, "dist");
export const binPath = join(distDirectory, "bin.js");
export const contractsUrl = pathToFileURL(join(distDirectory, "contracts", "index.js")).href;

const temporaryDirectories: string[] = [];

export async function temporaryProject(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), "chekr-cli-"));
  temporaryDirectories.push(cwd);
  await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, "package.json"), '{"type":"module"}\n');
  return cwd;
}

export async function cleanupProjects(): Promise<void> {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
}

export async function writeConfig(cwd: string, config: unknown): Promise<void> {
  await writeFile(
    join(cwd, "chekr.config.ts"),
    `import { defineConfig } from ${JSON.stringify(contractsUrl)};\n` +
      `export default defineConfig(${JSON.stringify(config, null, 2)});\n`,
  );
}

export async function writeChecker(cwd: string, name: string, source: string): Promise<void> {
  const directory = join(cwd, ".chekr", "checks");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${name}.ts`), source);
}

export function checkerSource(name: string, body = "return { issues: [] };", input = ""): string {
  return (
    `import { defineChecker } from ${JSON.stringify(contractsUrl)};\n` +
    `export default defineChecker({ name: ${JSON.stringify(name)}, description: ${JSON.stringify(`${name} checker`)}, run(${input}) { ${body} } });\n`
  );
}

export function spawnCli(args: readonly string[], cwd: string = cliDirectory) {
  return spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", binPath, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 15_000,
  });
}
