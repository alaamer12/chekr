/**
 * Stub — fix command ships post-MVP (plan.md Phase 5).
 * @param {Record<string, string | boolean>} _flags
 * @param {string[]} _positionals
 * @param {string} _cwd
 */
export async function fixCommand(_flags, _positionals, _cwd, context = {}) {
  context.logger?.error("chekr fix is not yet implemented.");
  return { passed: false };
}
