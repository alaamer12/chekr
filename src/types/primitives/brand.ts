/**
 * Tier 1 phantom brand marker using a set-shaped symbol property so stacked
 * brands intersect cleanly without collapsing to `never`.
 */
declare const brandTag: unique symbol;

export type Brand<Name extends string> = {
  readonly [brandTag]: { readonly [Key in Name]: true };
};

/**
 * Exhaustiveness helper for closed sets and tagged unions.
 * Placing `assertNever(x)` in the default branch makes adding a new union
 * member a compile-time error until every switch handles it.
 */
export function assertNever(value: never, label = "Unexpected value"): never {
  throw new TypeError(`${label}: ${String(value)}`);
}
