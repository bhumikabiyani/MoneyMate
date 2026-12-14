import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';

export type CreatedPush = {
  accountId: string;
  authorization: string;
  spaceId: string;
  entityId: string;
  event: 'expense_created' | 'settlement_created';
  isCurrent(): boolean;
};

/** Delivery is informational. The Edge Function owns the claim, audience and receipts. */
export function createPushDelivery(client: Pick<SupabaseClient<Database>, 'functions'>) {
  const pending = new Map<string, Promise<void>>();

  return function notifyCreated(creation: CreatedPush): Promise<void> {
    const { accountId, authorization, spaceId, entityId, event, isCurrent } = creation;
    if (!isCurrent()) return Promise.resolve();
    const key = JSON.stringify([accountId, event, spaceId, entityId]);
    const ongoing = pending.get(key);
    if (ongoing) return ongoing;

    const send = async () => {
      for (let attempt = 0; attempt < 2 && isCurrent(); attempt += 1) {
        try {
          const { error } = await client.functions.invoke('notify-space', {
            headers: { Authorization: authorization },
            body: { space_id: spaceId, entity_id: entityId, event },
            timeout: 6000,
          });
          if (!error) return;
          // A second request uses the same entity. If the first request
          // already claimed it, the server reports success without resending.
          const transient = error instanceof FunctionsFetchError || error instanceof FunctionsRelayError ||
            (error instanceof FunctionsHttpError && error.context.status >= 500);
          if (!transient) return;
        } catch {
          // A thrown transport error is also ambiguous. Try once under the same session.
        }
      }
    };
    const result = send().finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  };
}
