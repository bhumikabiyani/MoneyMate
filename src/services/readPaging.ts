export const IN_FILTER_CHUNK_SIZE = 100;

/** Max chunk requests in flight at once, so very large histories don't fan out unbounded. */
export const CHUNK_CONCURRENCY = 4;

export function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) throw new Error('chunkArray: size must be positive');
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Maps `fn` over `items` with at most `limit` calls in flight.
 * Results keep the input order. Rejects on the first failure.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]);
    }
  };

  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker);
  await Promise.all(workers);
  return results;
}

/** Pages an ordered query and deduplicates by its actual row identity. */
export async function readAllPages<T>(
  read: (from: number, to: number) => Promise<T[]>,
  identity: (row: T) => string,
  pageSize = 200,
): Promise<T[]> {
  const rows = new Map<string, T>();
  for (let page = 0; page < 1000; page++) {
    const offset = page * pageSize;
    const batch = await read(offset, offset + pageSize - 1);
    for (const row of batch) {
      const key = identity(row);
      if (!rows.has(key)) rows.set(key, row);
    }
    if (batch.length < pageSize) return [...rows.values()];
  }
  throw new Error('The result exceeds the read limit.');
}

/** Bound simultaneous requests across screens, rather than once per table. */
export function createReadQueue(limit = CHUNK_CONCURRENCY) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(read: () => Promise<T>): Promise<T> {
    if (active === limit) await new Promise<void>((resume) => waiting.push(resume));
    else active++;
    try {
      return await read();
    } finally {
      const resume = waiting.shift();
      if (resume) resume();
      else active--;
    }
  };
}
