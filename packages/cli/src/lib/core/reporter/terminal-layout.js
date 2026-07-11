export function column(value, width, alignment = "left", padChar = " ") {
  const text = String(value ?? "");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Strip ANSI codes for length calc
  const plainText = text.replace(/\x1b\[[0-9;]*m/g, "");
  if (plainText.length >= width) return text;
  const padding = padChar.repeat(width - plainText.length);
  return alignment === "right" ? padding + text : text + padding;
}

export function row(values, widths = []) {
  return values
    .map((value, index) => column(value, widths[index] ?? String(value ?? "").length))
    .join("  ")
    .trimEnd();
}

export function table(headers, rows, options = {}) {
  const columnWidths =
    options.widths ||
    headers.map((header, index) =>
      Math.max(
        // biome-ignore lint/suspicious/noControlCharactersInRegex: Strip ANSI codes
        String(header).replace(/\x1b\[[0-9;]*m/g, "").length,
        // biome-ignore lint/suspicious/noControlCharactersInRegex: Strip ANSI codes
        ...rows.map((entry) => String(entry[index] ?? "").replace(/\x1b\[[0-9;]*m/g, "").length),
      ),
    );

  const headerRow = row(headers, columnWidths);
  const separatorRow = row(
    columnWidths.map((width) => "-".repeat(width)),
    columnWidths,
  );
  const dataRows = rows.map((entry) => row(entry, columnWidths));

  return [headerRow, separatorRow, ...dataRows];
}

export function heading(value) {
  return `\n${value}\n`;
}
export function separator(width = 70, character = "─") {
  return character.repeat(width);
}
export function status(label, value) {
  return `${label}: ${value}`;
}
export function renderStepLabel(step, name, width = 50) {
  return column(`🔍 Step ${step}:  ${name}`, width);
}
