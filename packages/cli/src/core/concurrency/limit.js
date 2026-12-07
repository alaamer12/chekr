export function createLimiter(concurrency) {
  if (!Number.isSafeInteger(concurrency) || concurrency <= 0) {
    throw new TypeError("Concurrency limit must be a positive safe integer");
  }

  let activeCount = 0;
  const queue = [];

  const next = () => {
    if (activeCount >= concurrency || queue.length === 0) return;
    activeCount += 1;
    const item = queue.shift();
    item();
  };

  const run = (fn, signal) => {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new Error("Aborted"));
    }

    return new Promise((resolve, reject) => {
      const execute = () => {
        if (signal?.aborted) {
          activeCount -= 1;
          next();
          reject(signal.reason ?? new Error("Aborted"));
          return;
        }

        Promise.resolve()
          .then(fn)
          .then(
            (value) => {
              activeCount -= 1;
              next();
              resolve(value);
            },
            (error) => {
              activeCount -= 1;
              next();
              reject(error);
            },
          );
      };

      queue.push(execute);
      next();
    });
  };

  Object.defineProperties(run, {
    activeCount: { get: () => activeCount },
    pendingCount: { get: () => queue.length },
  });

  return run;
}

export async function mapConcurrent(items, concurrency, mapper, options = {}) {
  const { signal } = options;
  const limit = createLimiter(concurrency);
  return Promise.all(items.map((item, index) => limit(() => mapper(item, index), signal)));
}
