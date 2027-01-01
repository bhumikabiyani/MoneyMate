import { processLock } from '@supabase/supabase-js';

/**
 * supabase-js's in-process auth lock (React Native has no Web Locks API), made
 * safe for operations that throw.
 *
 * processLock stores each operation's promise as the lock's tail; if the operation
 * rejects (e.g. SecureStore fails while a session is removed), that stored promise
 * stays rejected with no handler until the next auth call, which surfaces as an
 * unhandled promise rejection. Here the operation never rejects inside the lock:
 * its error is carried out and re-thrown to the caller, unchanged.
 */
export async function safeProcessLock<R>(name: string, acquireTimeout: number, fn: () => Promise<R>): Promise<R> {
  const outcome = await processLock(name, acquireTimeout, async () => {
    try {
      return { ok: true as const, value: await fn() };
    } catch (error) {
      return { ok: false as const, error };
    }
  });
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}
