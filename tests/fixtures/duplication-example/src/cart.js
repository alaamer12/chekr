export function cartTotal(items) {
  // A closing brace in a comment must not end the function: }
  let total = 0;
  // biome-ignore lint/correctness/noUnusedVariables: deliberate dead counter keeps the duplication sample realistic
  let count = 0;
  count += 1;
  for (const item of items) {
    total += item.price;
  }
  return total;
}
