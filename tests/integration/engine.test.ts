import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../../src/core/engine.ts";

const temporaryDirectories: string[] = [];
const contractsUrl = new URL("../../src/contracts/index.ts", import.meta.url).href;

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function project() {
  const cwd = await mkdtemp(join(tmpdir(), "chekr-engine-"));
  temporaryDirectories.push(cwd);
  await mkdir(join(cwd, "src"), { recursive: true });
  await mkdir(join(cwd, ".chekr", "checks"), { recursive: true });
  return cwd;
}

async function writeConfig(cwd: string, checkers: unknown, overrides = "") {
  const source = `
import { defineConfig } from ${JSON.stringify(contractsUrl)};
export default defineConfig({
  targets: {
    source: { root: ".", include: ["src/**/*.js"], exclude: [], gitignore: false },
  },
  checkers: ${JSON.stringify(checkers)},
  ${overrides}
});
`;
  await writeFile(join(cwd, "chekr.config.js"), source);
}

async function writeChecker(cwd: string, name: string, source: string) {
  await writeFile(join(cwd, ".chekr", "checks", `${name}.js`), source);
}

describe("engine", () => {
  it("aggregates repeated findings into one logical issue", async () => {
    const cwd = await project();
    await writeFile(join(cwd, "src", "a.js"), 'const color = "#ffffff";\n');
    await writeFile(join(cwd, "src", "b.js"), 'const color = "#ffffff";\n');
    await writeChecker(
      cwd,
      "colors",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "colors",
  description: "Find colors",
  run({ files }) {
    return { issues: files.filter((file) => file.text.includes("#ffffff")).map((file) => ({
      issueId: "raw-color",
      rule: "raw-color",
      message: "Use a token",
      severity: "error",
      fixStrategy: "use-token",
      occurrences: [{ file: file.path, line: 1 }],
    })) };
  },
});`,
    );
    await writeConfig(cwd, {
      colors: { module: "./.chekr/checks/colors.js", target: "source" },
    });

    const result = await run({ cwd });

    expect(result.status).toBe("failed");
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.occurrences).toHaveLength(2);
    expect(result.summary.occurrences).toBe(2);
    expect(result.summary.affectedFiles).toBe(2);
  });

  it("isolates checker errors and continues by default", async () => {
    const cwd = await project();
    await writeFile(join(cwd, "src", "a.js"), "export const value = 1;\n");
    await writeChecker(
      cwd,
      "broken",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({ name: "broken", description: "Broken", run() { throw new Error("boom"); } });`,
    );
    await writeChecker(
      cwd,
      "healthy",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({ name: "healthy", description: "Healthy", run() { return { issues: [] }; } });`,
    );
    await writeConfig(cwd, {
      broken: { module: "./.chekr/checks/broken.js", target: "source" },
      healthy: { module: "./.chekr/checks/healthy.js", target: "source" },
    });

    const result = await run({ cwd });

    expect(result.errors).toHaveLength(1);
    expect(result.checkers.map((checker) => checker.status)).toEqual(["error", "passed"]);
  });

  it("marks later checkers skipped in fail-fast mode", async () => {
    const cwd = await project();
    await writeFile(join(cwd, "src", "a.js"), "export const value = 1;\n");
    await writeChecker(
      cwd,
      "failing",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "failing",
  description: "Fails",
  run({ files }) {
    return { issues: files.length ? [{
      issueId: "failure",
      rule: "failure",
      message: "Failure",
      severity: "error",
      occurrences: [{ file: files[0].path, line: 1 }],
    }] : [] };
  },
});`,
    );
    await writeChecker(
      cwd,
      "later",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({ name: "later", description: "Later", run() { throw new Error("must not run"); } });`,
    );
    await writeConfig(cwd, {
      failing: { module: "./.chekr/checks/failing.js", target: "source" },
      later: { module: "./.chekr/checks/later.js", target: "source" },
    });

    const result = await run({ cwd, failFast: true });

    expect(result.checkers[0]?.status).toBe("failed");
    expect(result.checkers[1]).toMatchObject({ status: "skipped", reason: "fail-fast" });
    expect(result.errors).toHaveLength(0);
  });

  it("treats an empty checker selection as a no-op without resolving targets", async () => {
    const cwd = await project();
    await writeConfig(cwd, {
      missing: { module: "./.chekr/checks/missing.js", target: "source" },
    });

    const result = await run({
      cwd,
      checkers: [],
      targets: { source: "changed" },
    });

    expect(result.status).toBe("passed");
    expect(result.checkers).toEqual([]);
    expect(result.summary.checkers).toBe(0);
  });

  it("cancels cooperative checker work and marks the run cancelled", async () => {
    const cwd = await project();
    await writeFile(join(cwd, "src", "a.js"), "export const value = 1;\n");
    await writeChecker(
      cwd,
      "waiting",
      `import { defineChecker } from ${JSON.stringify(contractsUrl)};
export default defineChecker({
  name: "waiting",
  description: "Waits for cancellation",
  run({ signal, progress }) {
    progress({ phase: "started", completed: 0, total: 1 });
    return new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  },
});`,
    );
    await writeConfig(cwd, {
      waiting: { module: "./.chekr/checks/waiting.js", target: "source" },
    });
    const controller = new AbortController();

    const result = await run({
      cwd,
      signal: controller.signal,
      onProgress(checker, update) {
        if (checker === "waiting" && update.phase === "started") controller.abort();
      },
    });

    expect(result.status).toBe("cancelled");
    expect(result.passed).toBe(false);
    expect(result.checkers[0]).toMatchObject({ status: "skipped", reason: "cancelled" });
  });
});
