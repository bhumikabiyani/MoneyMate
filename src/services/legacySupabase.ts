import type { SupabaseClient } from '@supabase/supabase-js';

/** The archived device-ID screens have no transport in the application. */
export function getLegacyClient(): SupabaseClient | null {
  return null;
}
