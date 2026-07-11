export function column(value, width, alignment = "left") {
  const text = String(value ?? "");
  if (text.length >= width) return text;
  const padding = " ".repeat(width - text.length);
  return alignment === "right" ? padding + text : text + padding;
}

export function row(values, widths = []) {
  return values.map((value, index) => column(value, widths[index] ?? String(value ?? "").length)).join("  ").trimEnd();
}

export function table(headers, rows) {
  const widths = headers.map((header, index) => Math.max(String(header).length, ...rows.map((entry) => String(entry[index] ?? "").length)));
  return [row(headers, widths), row(widths.map((width) => "-".repeat(width)), widths), ...rows.map((entry) => row(entry, widths))];
}

export function heading(value) { return `\n${value}\n`; }
export function separator(width = 70, character = "─") { return character.repeat(width); }
export function status(label, value) { return `${label}: ${value}`; }
export function renderStepLabel(step, name, width = 50) { return column(`🔍 Step ${step}:  ${name}`, width); }