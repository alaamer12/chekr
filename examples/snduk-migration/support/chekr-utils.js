export function buildIgnoredLines(lines, marker = "@chekr-ignore") {
  const source = Array.isArray(lines) ? lines : String(lines).split("\n");
  const ignored = new Set();
  let blockStart = null;

  for (let index = 0; index < source.length; index += 1) {
    const line = source[index];
    if (line.includes(`${marker}-start`)) {
      blockStart = index + 1;
      ignored.add(index + 1);
      continue;
    }
    if (line.includes(`${marker}-end`)) {
      if (blockStart !== null) {
        for (let current = blockStart; current <= index + 1; current += 1) ignored.add(current);
        blockStart = null;
      }
      continue;
    }
    if (blockStart !== null || line.includes(marker)) ignored.add(index + 1);
  }

  return ignored;
}
