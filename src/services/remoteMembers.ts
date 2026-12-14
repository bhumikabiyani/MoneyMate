import type { SupabaseClient } from '@supabase/supabase-js';
import { parseDeepLink } from '../navigation/deepLinks';
import type { Database } from '../types/database';
import { spaceKinds } from './spaces';
import {
  InvitationError, invitationError, isInviteRole, normalizeInviteCode, validInviteToken,
  type AcceptedInvite, type CreatedInvite, type InviteCredential, type InvitePreview, type MemberManagementAdapter, type PendingInvite,
} from './invitations';

type Payload = Record<string, unknown>;
const isObject = (value: unknown): value is Payload => !!value && typeof value === 'object' && !Array.isArray(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isId = (value: unknown): value is string => typeof value === 'string' &&
  /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
const isNullableText = (value: unknown): value is string | null => value === null || typeof value === 'string';

function credentialBody(credential: InviteCredential) {
  if (credential.token && credential.code === undefined && validInviteToken(credential.token)) return { token: credential.token };
  const code = credential.code && normalizeInviteCode(credential.code);
  if (code && credential.token === undefined) return { code };
  throw new InvitationError('invalid_input');
}

async function edgeError(error: unknown) {
  const context = isObject(error) ? error.context : null;
  if (!isObject(context) || typeof context.json !== 'function') return new InvitationError('unavailable');
  const status = typeof context.status === 'number' ? context.status : undefined;
  try {
    const body: unknown = await context.json();
    return invitationError(isObject(body) && isObject(body.error) ? body.error.code : undefined, status);
  } catch {
    return invitationError(undefined, status);
  }
}

/** Injected by Issue #12 after the account and onboarding gates. No network calls on import. */
export function createRemoteMembers(client: SupabaseClient<Database>, isCurrentAccount: (accountId: string) => boolean): MemberManagementAdapter {
  const requireCurrent = (accountId: string) => {
    if (!isCurrentAccount(accountId)) throw new InvitationError('not_authenticated');
  };

  async function authorized<T>(accountId: string, action: (authorization: string, signal: AbortSignal) => Promise<T>): Promise<T> {
    requireCurrent(accountId);
    const { data, error } = await client.auth.getSession().catch(() => { throw new InvitationError('unavailable'); });
    requireCurrent(accountId);
    if (error || data.session?.user.id !== accountId || !data.session.access_token) {
      throw new InvitationError('not_authenticated');
    }
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 12_000);
    try {
      const result = await action(`Bearer ${data.session.access_token}`, abort.signal);
      requireCurrent(accountId);
      return result;
    } catch (error) {
      requireCurrent(accountId);
      throw error instanceof InvitationError ? error : new InvitationError('unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  function invoke<T>(accountId: string, name: 'invite-create' | 'invite-preview' | 'invite-accept' | 'invite-revoke',
    content: Payload, parse: (data: Payload) => T) {
    return authorized(accountId, async (Authorization, signal) => {
      // Pin the JWT to the checked account even if auth changes before fetch.
      const { data, error } = await client.functions.invoke<unknown>(name, { body: content, headers: { Authorization }, signal });
      if (error) throw await edgeError(error);
      if (!isObject(data)) throw new InvitationError('unavailable');
      return parse(data);
    });
  }

  return {
    createInvite(accountId, args) {
      return invoke(accountId, 'invite-create', args, (row): CreatedInvite => {
        if (!isId(row.invitation_id) || typeof row.link !== 'string' ||
          parseDeepLink(row.link)?.type !== 'invite' || typeof row.code !== 'string' ||
          !normalizeInviteCode(row.code) || !isDate(row.expires_at)) throw new InvitationError('unavailable');
        return { invitation_id: row.invitation_id, link: row.link, code: row.code, expires_at: row.expires_at };
      });
    },
    async previewInvite(accountId, credential) {
      return invoke(accountId, 'invite-preview', credentialBody(credential), (row): InvitePreview => {
        const kind = row.space_kind === null ? null : spaceKinds.find((kind) => kind === row.space_kind);
        if (typeof row.space_name !== 'string' || kind === undefined || !isInviteRole(row.role) ||
          !isDate(row.expires_at) || typeof row.member_count !== 'number' || !Number.isSafeInteger(row.member_count) ||
          row.member_count < 1 || !isObject(row.invited_by) || !isNullableText(row.invited_by.display_name) ||
          !isNullableText(row.invited_by.avatar)) throw new InvitationError('unavailable');
        return { space_name: row.space_name, space_kind: kind, role: row.role, member_count: row.member_count,
          expires_at: row.expires_at, invited_by: { display_name: row.invited_by.display_name, avatar: row.invited_by.avatar } };
      });
    },
    async acceptInvite(accountId, credential) {
      return invoke(accountId, 'invite-accept', credentialBody(credential), (row): AcceptedInvite => {
        if (!isId(row.space_id) || !isInviteRole(row.role)) throw new InvitationError('unavailable');
        return { space_id: row.space_id, role: row.role };
      });
    },
    revokeInvite(accountId, args) {
      return invoke(accountId, 'invite-revoke', args, (row) => {
        if (row.revoked !== true) throw new InvitationError('unavailable');
      });
    },
    listInvites(accountId, args) {
      return authorized(accountId, async (Authorization, signal) => {
        const pageSize = 200;
        const pending = new Map<string, PendingInvite>();
        for (let offset = 0; ; offset += pageSize) {
          requireCurrent(accountId);
          const { data, error } = await client.rpc('list_space_invitations', args)
            .setHeader('Authorization', Authorization).abortSignal(signal)
            .order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize - 1);
          if (error) throw invitationError(error.code);
          for (const invite of data) pending.set(invite.id, invite);
          if (data.length < pageSize) return [...pending.values()];
        }
      });
    },
    changeRole(accountId, args) {
      return authorized(accountId, async (Authorization, signal) => {
        const { error } = await client.rpc('change_role', args).setHeader('Authorization', Authorization).abortSignal(signal);
        if (error) throw invitationError(error.code);
      });
    },
    removeMember(accountId, args) {
      return authorized(accountId, async (Authorization, signal) => {
        const { error } = await client.rpc('remove_member', args).setHeader('Authorization', Authorization).abortSignal(signal);
        if (error) throw invitationError(error.code);
      });
    },
  };
}
