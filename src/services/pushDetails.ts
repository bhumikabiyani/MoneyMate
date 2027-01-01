import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { supabase } from './supabase';

/**
 * Whether this account's notifications may name people, spaces and amounts. The
 * server writes each notification, so the choice is saved there and covers all of
 * the account's devices.
 */
export function createPushDetails(client: SupabaseClient<Database>) {
  // Pins the checked session, so a choice is never saved to an account signed in later.
  async function authorization(accountId: string) {
    const { data, error } = await client.auth.getSession();
    if (error || data.session?.user.id !== accountId) throw new Error('Account changed.');
    return `Bearer ${data.session.access_token}`;
  }
  return {
    /** Null when the server does not offer the choice yet. */
    async load(accountId: string): Promise<boolean | null> {
      const { data, error } = await client.rpc('get_my_profile')
        .setHeader('Authorization', await authorization(accountId));
      if (error || data?.id !== accountId) throw new Error('Notification setting could not be loaded.');
      return typeof data.push_details === 'boolean' ? data.push_details : null;
    },
    async save(accountId: string, enabled: boolean): Promise<void> {
      const { error } = await client.rpc('set_push_details', { p_enabled: enabled })
        .setHeader('Authorization', await authorization(accountId));
      if (error) throw new Error('Notification setting could not be saved.');
    },
  };
}

export const pushDetails = supabase ? createPushDetails(supabase) : null;
