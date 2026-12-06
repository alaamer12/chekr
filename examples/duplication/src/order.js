export function orderPrice(products) {
  let result = 0;
  let count = 0;
  count += 1;
  for (const product of products) {
    result += product.price;
  }
  return result;
}
