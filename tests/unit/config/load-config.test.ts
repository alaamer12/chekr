import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../../src/core/config/load-config.ts";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project() {
  const cwd = await mkdtemp(join(tmpdir(), "chekr-config-load-"));
  temporaryDirectories.push(cwd);
  await writeFile(join(cwd, "package.json"), JSON.stringify({ type: "module" }));
  return cwd;
}

describe("loadConfig", () => {
  it("returns an empty config when the default file is missing", async () => {
    const cwd = await project();
    await expect(loadConfig(cwd)).resolves.toEqual({ targets: {}, checkers: {} });
  });

  it("throws when an explicitly named config is missing", async () => {
    const cwd = await project();
    await expect(loadConfig(cwd, "missing.config.js")).rejects.toThrow("Failed to load config");
  });

  it("imports and validates the default JS config", async () => {
    const cwd = await project();
    await writeFile(
      join(cwd, "chekr.config.js"),
      `export default {
        targets: { source: { mode: "full" } },
        checkers: { colors: { module: "./checks/colors.js", target: "source" } },
      };`,
    );

    await expect(loadConfig(cwd)).resolves.toEqual({
      targets: { source: { mode: "full" } },
      checkers: { colors: { module: "./checks/colors.js", target: "source" } },
    });
  });

  it("resolves an explicit relative config path from cwd", async () => {
    const cwd = await project();
    await writeFile(
      join(cwd, "custom.config.mjs"),
      "export default { targets: {}, checkers: {} };",
    );

    await expect(loadConfig(cwd, "custom.config.mjs")).resolves.toEqual({
      targets: {},
      checkers: {},
    });
  });

  it("requires a default export", async () => {
    const cwd = await project();
    await writeFile(
      join(cwd, "chekr.config.js"),
      "export const config = { targets: {}, checkers: {} };",
    );

    await expect(loadConfig(cwd)).rejects.toThrow("must have a default export");
  });

  it("rejects invalid config shapes and references", async () => {
    const cwd = await project();
    await writeFile(join(cwd, "chekr.config.js"), "export default { targets: {} };");
    await expect(loadConfig(cwd)).rejects.toThrow("Config checkers are required");

    await writeFile(
      join(cwd, "invalid.config.mjs"),
      `export default {
        targets: {},
        checkers: { colors: { module: "./checks/colors.js", target: "missing" } },
      };`,
    );
    await expect(loadConfig(cwd, "invalid.config.mjs")).rejects.toThrow('Unknown target "missing"');
  });

  it("surfaces syntax and dependency import failures instead of returning an empty config", async () => {
    const cwd = await project();
    await writeFile(join(cwd, "chekr.config.js"), "export default {");
    await expect(loadConfig(cwd)).rejects.toThrow("Failed to load config");

    await writeFile(
      join(cwd, "dependency.config.mjs"),
      'import "./missing.ts"; export default { targets: {}, checkers: {} };',
    );
    await expect(loadConfig(cwd, "dependency.config.mjs")).rejects.toThrow("Failed to load config");
  });
});
