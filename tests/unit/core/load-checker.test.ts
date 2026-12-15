import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadChecker } from "../../../src/core/checkers/load-checker.ts";
import { toAbsolutePath } from "../../../src/types/index.ts";

const temporaryDirectories: string[] = [];
const contractsUrl = new URL("../../../src/contracts/index.ts", import.meta.url).href;

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project() {
  const cwd = await mkdtemp(join(tmpdir(), "chekr-loader-"));
  temporaryDirectories.push(cwd);
  await mkdir(join(cwd, "checker"), { recursive: true });
  await writeFile(
    join(cwd, "checker", "index.js"),
    `import { defineChecker } from ${JSON.stringify(contractsUrl)};
import { label } from "./helper.js";
export default defineChecker({ name: "checker", description: label, run() { return { issues: [] }; } });`,
  );
  await writeFile(join(cwd, "checker", "helper.js"), 'export const label = "before";\n');
  return cwd;
}

describe("loadChecker", () => {
  it("includes sibling helper modules in the checker fingerprint", async () => {
    const cwd = await project();
    const first = await loadChecker("./checker", toAbsolutePath(cwd));
    await writeFile(join(cwd, "checker", "helper.js"), 'export const label = "after";\n');
    const second = await loadChecker("./checker", toAbsolutePath(cwd));

    expect(first.definition.name).toBe("checker");
    expect(second.sourceHash).not.toBe(first.sourceHash);
  });
});
