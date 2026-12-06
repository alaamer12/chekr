function expandBraces(pattern) {
  const match = pattern.match(/\{([^}]+)\}/);
  if (!match) return [pattern];

  const alternatives = match[1].split(",").map((value) => value.trim());
  return alternatives.flatMap((alternative) =>
    expandBraces(pattern.replace(match[0], alternative)),
  );
}

function globToRegExp(glob) {
  let regex = "^";
  let index = 0;

  while (index < glob.length) {
    if (glob[index] === "*" && glob[index + 1] === "*") {
      if (glob[index + 2] === "/") {
        regex += "(?:.*/)?";
        index += 3;
      } else {
        regex += ".*";
        index += 2;
      }
      continue;
    }

    if (glob[index] === "*") {
      regex += "[^/]*";
      index += 1;
      continue;
    }

    if (glob[index] === "?") {
      regex += "[^/]";
      index += 1;
      continue;
    }

    regex += glob[index].replace(/[.+^${}()|[\]\\]/g, "\\$&");
    index += 1;
  }

  return new RegExp(`${regex}$`);
}

export function matchesAny(filePath, patterns) {
  if (!patterns?.length) return true;
  const normalized = filePath.replace(/\\/g, "/");
  return patterns.some((pattern) =>
    expandBraces(pattern).some((expanded) => globToRegExp(expanded).test(normalized)),
  );
}
