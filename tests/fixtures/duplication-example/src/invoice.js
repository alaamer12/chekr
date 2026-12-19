export function invoiceSum(lines) {
  let amount = 0;
  // biome-ignore lint/correctness/noUnusedVariables: deliberate dead counter keeps the duplication sample realistic
  let count = 0;
  count += 1;
  for (const line of lines) {
    amount += line.cost;
  }
  return amount;
}
