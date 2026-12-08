import { isPositiveIntNumber, type WorkerCount } from "../../types/index.ts";

export interface ConcurrencyLimiter {
  <TResult>(fn: () => TResult | Promise<TResult>, signal?: AbortSignal): Promise<TResult>;
  readonly activeCount: number;
  readonly pendingCount: number;
}

export function createLimiter(concurrency: WorkerCount | number): ConcurrencyLimiter {
  if (!isPositiveIntNumber(concurrency)) {
    throw new TypeError("Concurrency limit must be a positive safe integer");
  }

  let activeCount = 0;
  const queue: Array<() => void> = [];

  const next = (): void => {
    if (activeCount >= concurrency || queue.length === 0) return;
    activeCount += 1;
    const item = queue.shift();
    item?.();
  };

  const run = <TResult>(
    fn: () => TResult | Promise<TResult>,
    signal?: AbortSignal,
  ): Promise<TResult> => {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? new Error("Aborted"));
    }

    return new Promise<TResult>((resolve, reject) => {
      const execute = (): void => {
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
            (error: unknown) => {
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

  return run as ConcurrencyLimiter;
}

export async function mapConcurrent<TInput, TOutput>(
  items: readonly TInput[],
  concurrency: WorkerCount | number,
  mapper: (item: TInput, index: number) => Promise<TOutput> | TOutput,
  options: { readonly signal?: AbortSignal } = {},
): Promise<readonly TOutput[]> {
  const { signal } = options;
  const limit = createLimiter(concurrency);
  return Promise.all(items.map((item, index) => limit(() => mapper(item, index), signal)));
}
