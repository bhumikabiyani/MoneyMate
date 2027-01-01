import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';
import { invitationError } from './invitations';
import { SpaceAccessError, type SpaceAdapter } from './spaces';

/** Shared-space administration. All writes use the JWT of the checked account. */
export function createRemoteSpaces(client: SupabaseClient<Database>, current: (id: string) => number | null):
  Pick<SpaceAdapter, 'create' | 'update' | 'leave'> {
  async function run<T>(id: string, operation: (authorization: string, signal: AbortSignal) => PromiseLike<{
    data: T | null; error: { code: string } | null;
  }>) {
    const epoch = current(id);
    const check = () => {
      if (epoch === null || current(id) !== epoch) throw new SpaceAccessError('Account changed.');
    };
    check();
    const { data, error } = await client.auth.getSession();
    check();
    if (error || data.session?.user.id !== id || !data.session.access_token) throw new SpaceAccessError('Sign in to manage spaces.');
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 12_000);
    try {
      const result = await operation(`Bearer ${data.session.access_token}`, abort.signal);
      check();
      if (result.error) throw invitationError(result.error.code);
      return result.data;
    } finally { clearTimeout(timer); }
  }

  return {
    async create(id, args) {
      const row = await run(id, (header, signal) => client.rpc('create_space', args)
        .setHeader('Authorization', header).abortSignal(signal));
      if (!row?.id || row.type !== 'shared') throw invitationError('unavailable');
      return row;
    },
    async update(id, spaceId, changes) {
      const rows = await run(id, (header, signal) => client.from('spaces').update(changes)
        .eq('id', spaceId).eq('type', 'shared').select('id').setHeader('Authorization', header).abortSignal(signal));
      if (rows?.length !== 1 || rows[0].id !== spaceId) throw new SpaceAccessError('Space access changed.');
    },
    async leave(id, args) {
      await run(id, (header, signal) => client.rpc('leave_space', args)
        .setHeader('Authorization', header).abortSignal(signal));
    },
  };
}
