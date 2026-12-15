export function orderPrice(products) {
  let result = 0;
  // biome-ignore lint/correctness/noUnusedVariables: deliberate dead counter keeps the duplication sample realistic
  let count = 0;
  count += 1;
  for (const product of products) {
    result += product.price;
  }
  return result;
}
