import { readFile } from "node:fs/promises";
import { type PackageVersion, toPackageVersion } from "../types/index.ts";

export async function packageVersion(): Promise<PackageVersion> {
  const raw = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  const parsed = JSON.parse(raw) as { readonly version?: unknown };
  return toPackageVersion(parsed.version);
}
