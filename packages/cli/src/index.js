#!/usr/bin/env node

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgv } from "./argv/parse-argv.js";
import { commandRegistry } from "./cli/command-registry.js";
import { renderGlobalHelp, renderHelp } from "./cli/help.js";
import { logger } from "./cli/logger.js";
import { resolveInvocation } from "./cli/resolve-invocation.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

async function main() {
  const cwd = process.cwd();

  try {
    const parsed = parseArgv(process.argv.slice(2));

    if (parsed.version) {
      logger.info(pkg.version);
      process.exit(0);
    }

    if (parsed.help) {
      const invocation = resolveInvocation(parsed);
      if (!parsed.commandExplicit) {
        logger.info(renderGlobalHelp(pkg.version, commandRegistry));
      } else {
        logger.info(
          renderHelp(
            pkg.version,
            invocation.definition,
            invocation.subcommand ? parsed.command : undefined,
          ),
        );
      }
      process.exit(0);
    }

    const invocation = resolveInvocation(parsed);
    const result = await invocation.handler(invocation.flags, invocation.positionals, cwd, {
      logger,
    });
    if (
      result &&
      result.passed === false &&
      !String(invocation.flags.report ?? "").endsWith(".json")
    )
      process.exitCode = 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(message);
    process.exitCode = 1;
  }
}

main();
