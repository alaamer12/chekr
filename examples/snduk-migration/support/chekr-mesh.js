export function createMeshOptimizer() {
  return {
    announce() {},
    skipPair() {
      return false;
    },
    complete(violations) {
      return { violations, meshSkippedPairs: 0, meshUsed: false };
    },
  };
}
