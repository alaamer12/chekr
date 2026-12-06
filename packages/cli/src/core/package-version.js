import { readFile } from "node:fs/promises";

export async function packageVersion() {
  const raw = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  return JSON.parse(raw).version;
}
