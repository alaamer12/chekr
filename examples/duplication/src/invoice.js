export function invoiceSum(lines) {
  let amount = 0;
  let count = 0;
  count += 1;
  for (const line of lines) {
    amount += line.cost;
  }
  return amount;
}
