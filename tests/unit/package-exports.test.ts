import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import * as api from "../../src/index.ts";

const execFileAsync = promisify(execFile);

describe("package exports", () => {
  it("exposes the side-effect-free public API", () => {
    expect(Object.keys(api).sort()).toEqual([
      "ChekrError",
      "ERROR_CATALOG",
      "defineChecker",
      "defineConfig",
      "isChekrError",
      "run",
    ]);
  });

  it("does not write to stdout when imported", async () => {
    const entry = new URL("../../src/index.ts", import.meta.url).href;
    const result = await execFileAsync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(entry)});`],
      { encoding: "utf8" },
    );

    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
  });

  it("declares the vNext binary and public subpaths", async () => {
    const packageUrl = new URL("../../package.json", import.meta.url);
    const manifest = JSON.parse(await readFile(fileURLToPath(packageUrl), "utf8"));

    expect(manifest.bin.chekr).toBe("./dist/bin.js");
    expect(Object.keys(manifest.exports).sort()).toEqual([
      ".",
      "./contracts",
      "./errors",
      "./reporters",
      "./types",
    ]);
  });
});
