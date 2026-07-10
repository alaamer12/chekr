/**
 * Resolve a step selector (id, name, or number) to a canonical check id.
 *
 * A selector may be:
 *  - an exact check id (`check_raw_colors`),
 *  - an id without the `check_` prefix (`raw_colors`),
 *  - a rule/step name, matched case-insensitively (`raw-colors`),
 *  - a step number, matched against the check's `step` field and, failing
 *    that, its 1-based discovery index.
 *
 * Resolution follows that fixed precedence and returns the first match, or
 * `null` when nothing matches.
 *
 * @param {string | number} selector
 * @param {import('../../core/loader.js').LoadedCheck[]} checks
 * @returns {string | null}
 */
export function resolveStepSelector(selector, checks) {
  if (selector === undefined || selector === null) return null;
  const raw = String(selector).trim();
  if (raw === "") return null;

  // 1. Exact id.
  const byExactId = checks.find((c) => c.id === raw);
  if (byExactId) return byExactId.id;

  // 2. Id without the `check_` prefix.
  const byBareId = checks.find((c) => c.id === `check_${raw}`);
  if (byBareId) return byBareId.id;

  // 3. Name (case-insensitive).
  const lowered = raw.toLowerCase();
  const byName = checks.find((c) => typeof c.name === "string" && c.name.toLowerCase() === lowered);
  if (byName) return byName.id;

  // 4. Step number: explicit `step` field first, then 1-based discovery index.
  const asNumber = Number(raw);
  if (Number.isInteger(asNumber) && asNumber > 0) {
    const byStepField = checks.find((c) => c.step === asNumber);
    if (byStepField) return byStepField.id;

    const byIndex = checks[asNumber - 1];
    if (byIndex) return byIndex.id;
  }

  return null;
}

/**
 * Resolve a list of selectors to canonical ids, dropping any that fail to
 * resolve. Order and duplicates from the input are preserved.
 *
 * @param {Array<string | number> | undefined} selectors
 * @param {import('../../core/loader.js').LoadedCheck[]} checks
 * @returns {string[]}
 */
export function resolveStepSelectors(selectors, checks) {
  if (!Array.isArray(selectors)) return [];
  const resolved = [];
  for (const selector of selectors) {
    const id = resolveStepSelector(selector, checks);
    if (id !== null) resolved.push(id);
  }
  return resolved;
}
