import { loadAllCheckerEntries } from "../cli/checkers.ts";
import { loadConfigForCommand } from "../cli/run-options.ts";
import { singleLine } from "../cli/text.ts";
import type {
  CliContext,
  CliOutcome,
  ParameterDefinition,
  ParameterDefinitionMap,
  ParsedArgv,
} from "../types/index.ts";

function compareText(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function formatParameter(name: string, definition: ParameterDefinition): string {
  const description =
    definition.description !== undefined && definition.description.length > 0
      ? ` — ${singleLine(definition.description)}`
      : "";
  const defaultValue = Object.hasOwn(definition, "default")
    ? `; default: ${JSON.stringify(definition.default)}`
    : "";
  return `${singleLine(name)} (${definition.type})${description}${defaultValue}`;
}

function appendParameters(
  lines: string[],
  parameters: ParameterDefinitionMap | undefined,
  prefix: string,
): void {
  const entries = Object.entries(parameters ?? {}).sort(([left], [right]) =>
    compareText(left, right),
  );
  if (entries.length === 0) {
    lines.push(`${prefix}parameters: none`);
    return;
  }
  lines.push(`${prefix}parameters:`);
  for (const [name, definition] of entries) {
    lines.push(`${prefix}  ${formatParameter(name, definition)}`);
  }
}

export async function listCommand(parsed: ParsedArgv, context: CliContext): Promise<CliOutcome> {
  const config = await loadConfigForCommand(context.cwd, parsed.flags.config);
  const checkers = await loadAllCheckerEntries(config, context.cwd);

  if (checkers.length === 0) {
    return { exitCode: 0, stdout: "No checkers registered.\n", stderr: "" };
  }

  const totalTasks = checkers.reduce(
    (sum, item) => sum + Math.max(1, item.tree.children.length),
    0,
  );
  const lines: string[] = [
    `Registered Checkers (${checkers.length} root${checkers.length === 1 ? "" : "s"}, ${totalTasks} total):`,
    "─".repeat(70),
  ];

  for (const checker of checkers) {
    const langBadge = ` [${checker.language}]`;
    const familyBadge =
      checker.tree.familyType !== undefined ? ` [${checker.tree.familyType}]` : "";
    lines.push(
      `● ${singleLine(checker.name)}${langBadge}${familyBadge} — ${singleLine(checker.definition.description)}`,
    );
    if (checker.doc !== undefined) {
      for (const docLine of checker.doc.split("\n")) {
        const clean = singleLine(docLine);
        if (clean.length > 0) lines.push(`│ ${clean}`);
      }
    }
    lines.push(
      `│ module: ${singleLine(checker.registration.module)}`,
      `│ target: ${singleLine(checker.registration.target)}`,
    );

    if (checker.tree.children.length === 0) {
      appendParameters(lines, checker.definition.parameters, "  ");
    } else {
      if (Object.keys(checker.definition.parameters ?? {}).length > 0) {
        appendParameters(lines, checker.definition.parameters, "│ ");
      }
      checker.tree.children.forEach((child, index) => {
        const isLast = index === checker.tree.children.length - 1;
        const branch = isLast ? "└──" : "├──";
        const cont = isLast ? "      " : "│     ";
        const disabled = checker.registration.children?.[child.localName]?.enabled === false;
        const stateTag = disabled ? " [disabled]" : "";
        lines.push(
          `${branch} ${singleLine(child.name)}${stateTag} — ${singleLine(child.description)}`,
        );
        if (child.doc !== undefined) {
          for (const docLine of child.doc.split("\n")) {
            const clean = singleLine(docLine);
            if (clean.length > 0) lines.push(`${cont}${clean}`);
          }
        }
        const childParams = Object.entries(child.definition.parameters ?? {});
        if (childParams.length > 0) {
          appendParameters(lines, child.definition.parameters, cont);
        }
      });
    }
    lines.push("");
  }

  return { exitCode: 0, stdout: `${lines.join("\n")}`, stderr: "" };
}
