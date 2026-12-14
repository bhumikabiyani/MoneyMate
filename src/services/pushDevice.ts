import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Enums } from '../types/database';
import type { SessionStorage } from './secureSessionStorage';

type Platform = Enums<'push_platform'>;
const requestTimeoutMs = 4000;
const tokenPattern = /^(Expo|Exponent)PushToken\[[\w-]+\]$/;

export function isExpoPushToken(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 && tokenPattern.test(value);
}

function whileActive<T>(signal: AbortSignal, work: () => PromiseLike<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('Push operation stopped.'));
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error('Push operation stopped.'));
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve().then(() => {
      if (signal.aborted) throw new Error('Push operation stopped.');
      return work();
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** The only stored token is the current device's token for this account. */
export function createPushDevice(
  client: SupabaseClient<Database>,
  storage: SessionStorage,
  generation: (id: string) => number | null,
  transport: Pick<SupabaseClient<Database>, 'from' | 'rpc'> = client,
) {
  const key = (id: string) => `push.device.v1.${id}`;
  let tail: Promise<unknown> = Promise.resolve();
  let active: { accountId: string; abort: AbortController } | undefined;
  let registered: { accountId: string; epoch: number; token: string } | undefined;
  let desired: { accountId: string; epoch: number; token: string; promise: Promise<boolean> } | undefined;

  function serialize<T>(run: () => Promise<T>) {
    const result = tail.then(run, run);
    tail = result.catch(() => undefined);
    return result;
  }

  async function remove(accountId: string, token: string, accessToken: string, signal: AbortSignal) {
    const { error } = await whileActive(signal, () => transport.from('push_tokens').delete()
      .eq('user_id', accountId).eq('token', token)
      .setHeader('Authorization', `Bearer ${accessToken}`).abortSignal(signal));
    if (error) throw new Error('Push token cleanup failed.');
  }

  return {
    register(accountId: string, token: string, platform: Platform, verifyOwnership = false) {
      const epoch = generation(accountId);
      if (epoch === null || !isExpoPushToken(token)) return Promise.resolve(false);
      if (desired?.accountId === accountId && desired.epoch === epoch && desired.token === token) return desired.promise;
      const wasRegistered = registered?.accountId === accountId && registered.epoch === epoch && registered.token === token;
      if (!desired && wasRegistered && !verifyOwnership) return Promise.resolve(true);
      const request = { accountId, epoch, token };
      const promise = serialize(async () => {
        if (generation(accountId) !== epoch || desired?.promise !== promise) return false;
        const abort = new AbortController();
        active = { accountId, abort };
        const timer = setTimeout(() => abort.abort(), requestTimeoutMs);
        const current = () => generation(accountId) === epoch && !abort.signal.aborted;
        try {
          const { data, error } = await whileActive(abort.signal, () => client.auth.getSession());
          if (error || !current() || data.session?.user.id !== accountId || !data.session.access_token) return false;
          const accessToken = data.session.access_token;
          if (wasRegistered && verifyOwnership) {
            const own = await whileActive(abort.signal, () => transport.from('push_tokens').select('id')
              .eq('user_id', accountId).eq('token', token).setHeader('Authorization', `Bearer ${accessToken}`)
              .abortSignal(abort.signal).maybeSingle());
            if (!current() || own.error) return false;
            if (own.data) return true;
            registered = undefined;
          }
          const previous = await whileActive(abort.signal, () => storage.getItem(key(accountId)));
          if (!current()) return false;
          if (previous && previous !== token) {
            if (!isExpoPushToken(previous)) return false;
            // The old token may already be gone even if the delete response is lost.
            if (registered?.accountId === accountId && registered.token === previous) registered = undefined;
            await remove(accountId, previous, accessToken, abort.signal);
          }
          if (!current() || desired?.promise !== promise) return false;
          // Persist before sending so a lost registration response can still
          // be cleaned up by sign-out. Do not abandon a storage write in flight.
          await storage.setItem(key(accountId), token);
          if (!current() || desired?.promise !== promise) return false;
          const { error: registerError } = await whileActive(abort.signal, () => {
            if (!current()) throw new Error('Account changed.');
            return transport.rpc('register_push_token', { p_token: token, p_platform: platform })
              .setHeader('Authorization', `Bearer ${accessToken}`).abortSignal(abort.signal);
          });
          if (registerError || !current()) return false;
          registered = request;
          return true;
        } catch {
          return false;
        } finally {
          clearTimeout(timer);
          if (active?.abort === abort) active = undefined;
        }
      });
      desired = { ...request, promise };
      void promise.then(() => { if (desired?.promise === promise) desired = undefined; });
      return promise;
    },

    /** Pinned to the departing JWT. RLS also protects a token already reassigned to another account. */
    async cleanup(accountId: string, accessToken: string, signal: AbortSignal) {
      if (registered?.accountId === accountId) registered = undefined;
      if (desired?.accountId === accountId) desired = undefined;
      if (active?.accountId === accountId) active.abort.abort();
      await serialize(async () => {
        try {
          const token = await whileActive(signal, () => storage.getItem(key(accountId)));
          if (!isExpoPushToken(token)) return;
          await remove(accountId, token, accessToken, signal);
          await storage.removeItem(key(accountId));
        } catch {
          // Retain the device token on uncertain cleanup. A later account can
          // register the same token, taking over ownership under the RPC policy.
        }
      });
    },
  };
}
